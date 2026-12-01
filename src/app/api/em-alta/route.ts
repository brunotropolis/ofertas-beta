import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { foraDoPerfil } from "@/lib/regras-perfil";
import { carregarBloqueios, bloqueadoPorLista } from "@/lib/bloqueados";

export const dynamic = "force-dynamic";

// GET /api/em-alta?perfil=<slug> — itens do dia mais recente da aba Em alta (sessão do painel; tabela só abre pra operador).
export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Faça login de novo" }, { status: 401 });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = supabase as any;
  const perfil = new URL(request.url).searchParams.get("perfil") || "";
  const { data: ult } = await db.from("em_alta").select("dia").eq("perfil", perfil).order("dia", { ascending: false }).limit(1).maybeSingle();
  const [{ data: status }, { data: p }] = await Promise.all([
    db.from("em_alta_status").select("fonte, ok, itens, erro, rodou_em").eq("perfil", perfil),
    db.from("perfis").select("id").eq("slug", perfil).maybeSingle(),
  ]);
  if (!ult) return NextResponse.json({ dia: null, itens: [], status: status ?? [] });
  const { data: itens, error } = await db.from("em_alta").select("id, fonte, lista, tipo, posicao, termo, titulo, plataforma, afiliado_url, url, imagem, preco, preco_de, variacao, vendidos, nota, subindo_google, score, extra, na_fila_em, coletado_em")
    .eq("perfil", perfil).eq("dia", ult.dia).order("score", { ascending: false }).limit(1500);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const bloq = await carregarBloqueios(db).catch(() => []);
  const perfilId = p?.id ?? null;
  const comFora = (itens ?? []).map((i: { titulo: string | null; tipo: string }) => ({
    ...i,
    fora: i.titulo ? (foraDoPerfil(perfilId, i.titulo) || bloqueadoPorLista(bloq, perfilId, i.titulo)) : null,
  }));
  return NextResponse.json({ dia: ult.dia, itens: comFora, status: status ?? [] });
}
