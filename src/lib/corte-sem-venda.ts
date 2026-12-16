// 16/12/2026 (Bruno: "produtos que foram postados e não foram convertendo... cortar ou substituir"). Corte automático:
// produto do ML ou da Shopee postado 3 vezes ou mais na geral das Maternas nos últimos 14 dias, sem nenhuma venda
// do produto na conta nesse tempo, entra na lista de bloqueio (produtos_bloqueados) por 30 dias. A vaga dele vai
// pro próximo da fila do publicador (substituto natural). Amazon fica fora: a venda dela não vem por produto e dia.
// Roda 1x por dia dentro do vigia (/api/cron/desempenho). Desfazer = CORTE_LIGADO = false e
// update produtos_bloqueados set ativo=false where motivo like 'sem venda%'.
import type { SupabaseClient } from "@supabase/supabase-js";

export const CORTE_LIGADO = true;
const GERAL = "c3fa658f-fb1d-4a65-a978-3576506e62a0";
const MATERNAS = "8e8332fa-ebd8-41d5-948f-21bb6cd27a97";
const MIN_POSTS = 3, DIAS = 14, DIAS_BLOQUEIO = 30;
const MOTIVO = "sem venda (corte automático)";

const PARADA = new Set(["de", "da", "do", "para", "com", "e", "em", "a", "o", "kit", "c", "un", "unidades"]);
const palavras = (s: string | null | undefined) =>
  (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 1 && !PARADA.has(w));

export type Corte = { termo: string; loja: string; posts: number; titulo: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function corteSemVenda(db: SupabaseClient<any>, aplicar: boolean): Promise<{ cortados: Corte[]; liberados: number }> {
  const desde = new Date(Date.now() - DIAS * 864e5).toISOString();
  type P = { offer: { title: string | null; platform: string | null; kind: string | null } | null };
  const posts: P[] = [];
  for (let de = 0; de < 20000; de += 1000) {
    const { data, error } = await db.from("publication_queue").select("offer:offers(title, platform, kind)")
      .eq("status", "published").contains("campaign_ids", [GERAL]).gte("published_at", desde).range(de, de + 999);
    if (error) throw new Error("fila: " + error.message);
    posts.push(...((data ?? []) as unknown as P[]));
    if (!data || data.length < 1000) break;
  }
  const grupos = new Map<string, { loja: string; n: number; titulo: string; chave: string[] }>();
  for (const p of posts) {
    const loja = p.offer?.platform || "";
    if ((loja !== "ml" && loja !== "shopee") || p.offer?.kind === "cupom") continue;
    const w = palavras(p.offer?.title).slice(0, 6);
    if (w.length < 3) continue;
    const k = loja + ":" + w.join(" ");
    const g = grupos.get(k) ?? { loja, n: 0, titulo: p.offer?.title || "", chave: w };
    g.n++; grupos.set(k, g);
  }
  const candidatos = [...grupos.values()].filter((g) => g.n >= MIN_POSTS);
  const cortados: Corte[] = [];
  if (candidatos.length) {
    const vendas: { source: string; product_name: string | null }[] = [];
    for (let de = 0; de < 40000; de += 1000) {
      const { data, error } = await db.from("affiliate_sales").select("source, product_name")
        .in("source", ["ml", "shopee"]).gte("sold_at", desde).range(de, de + 999);
      if (error) throw new Error("vendas: " + error.message);
      vendas.push(...((data ?? []) as { source: string; product_name: string | null }[]));
      if (!data || data.length < 1000) break;
    }
    const nomes = { ml: [] as Set<string>[], shopee: [] as Set<string>[] };
    for (const v of vendas) (nomes[v.source as "ml" | "shopee"] ??= []).push(new Set(palavras(v.product_name)));
    for (const g of candidatos) {
      const chave = g.chave.slice(0, 5), precisa = Math.min(4, chave.length);
      const vendeu = nomes[g.loja as "ml" | "shopee"].some((s) => chave.filter((w) => s.has(w)).length >= precisa);
      if (!vendeu) cortados.push({ termo: g.chave.slice(0, 5).join(" "), loja: g.loja, posts: g.n, titulo: g.titulo });
    }
  }
  let liberados = 0;
  if (aplicar) {
    // termo com as palavras sem acento: o bloqueio casa por "título contém o termo", então o termo tem que ser
    // pedaço contínuo do título. Uso as 5 primeiras palavras do título original como estão (sem acento, minúsculo).
    const { data: ja } = await db.from("produtos_bloqueados").select("termo").eq("ativo", true);
    const existentes = new Set(((ja ?? []) as { termo: string }[]).map((x) => x.termo));
    for (const c of cortados) {
      const termo = (c.titulo || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().split(" ").slice(0, 5).join(" ");
      c.termo = termo;
      if (!termo || existentes.has(termo)) continue;
      await db.from("produtos_bloqueados").insert({ termo, perfil_id: MATERNAS, motivo: `${MOTIVO}: ${c.posts} posts em ${DIAS} dias`, ativo: true });
    }
    // devolve depois de 30 dias (preço e mercado mudam)
    const limite = new Date(Date.now() - DIAS_BLOQUEIO * 864e5).toISOString();
    const { data: velhos } = await db.from("produtos_bloqueados").update({ ativo: false })
      .like("motivo", `${MOTIVO}%`).eq("ativo", true).lt("criado_em", limite).select("id");
    liberados = (velhos ?? []).length;
  }
  return { cortados, liberados };
}
