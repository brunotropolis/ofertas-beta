import { NextResponse } from "next/server";
import { segredoOk, dbServico } from "@/lib/em-alta/auth";
import { gravar, cruzar, shopeeMaisVendidos, mlTendencias, SEGMENTOS } from "@/lib/em-alta/servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// POST /api/cron/em-alta — parte do servidor da aba Em alta: Shopee (mais vendidos pela API de afiliado),
// tendências do ML (API oficial, se o app estiver configurado), cruzamento com o Google e oferta pronta por termo.
// Chamado pelo coletor do PC no fim da rodada e pelo n8n 1x por dia. Header x-em-alta-secret. Body { perfis?: string[] }.
export async function POST(request: Request) {
  if (!segredoOk(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const b = await request.json().catch(() => ({}));
  const perfis: string[] = (Array.isArray(b.perfis) && b.perfis.length ? b.perfis : Object.keys(SEGMENTOS)).filter((p: string) => SEGMENTOS[p]);
  const db = dbServico();
  const out = await Promise.all(perfis.map(async (perfil) => {
    const seg = SEGMENTOS[perfil];
    const r: Record<string, unknown> = { perfil };
    try { r.shopee = await gravar(db, perfil, "shopee", "mais_vendidos", await shopeeMaisVendidos(seg)); }
    catch (e) { r.shopee = (e as Error).message; await gravar(db, perfil, "shopee", "mais_vendidos", [], (e as Error).message).catch(() => {}); }
    try {
      const t = await mlTendencias(seg);
      if (t) r.ml_tendencias = await gravar(db, perfil, "ml", "tendencia", t);
      else r.ml_tendencias = "pelo coletor do PC";
    } catch (e) { r.ml_tendencias = (e as Error).message; }
    try { r.cruzar = await cruzar(db, perfil); } catch (e) { r.cruzar = (e as Error).message; }
    return r;
  }));
  return NextResponse.json({ ok: true, perfis: out });
}
