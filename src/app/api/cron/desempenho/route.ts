import { NextResponse } from "next/server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CORTE_LIGADO, corteSemVenda } from "@/lib/corte-sem-venda";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/cron/desempenho — vigia de DESEMPENHO do Ofertas Maternas (01/Dez, Bruno: "como criar alertas diários
 * pra saber que não está sendo postado, por exemplo da Shopee"). Chamado 1x por dia pelo n8n "OFERTAS | Vigia
 * Desempenho", que manda WhatsApp só quando `alertas` vem com algo. Header x-cron-secret = CRON_SECRET.
 * Olha: (1) posts de ontem por loja na geral contra a cota, (2) erro de envio, (3) leitura de venda atrasada
 * (ML, Shopee, Amazon), (4) venda de anteontem contra a mediana do mesmo dia da semana nas 4 semanas antes.
 * Anteontem e não ontem: a Shopee e a Amazon ainda estão chegando no dia seguinte.
 */
const GERAL_MATERNAS = "c3fa658f-fb1d-4a65-a978-3576506e62a0";
// cota da geral em dia normal (auto-enqueue.ts: META_ML, META_AMAZON, META_MAGALU, META_SHOPEE)
const COTA: Record<string, number> = { ml: 0.45, amazon: 0.33, magalu: 0.06, shopee: 0.15 }; // 08/Dez: Magalu 10% > 2%; Shopee 15% desde 05/12; 16/12: Magalu volta a 6% (link do app)
const NOME: Record<string, string> = { ml: "Mercado Livre", amazon: "Amazon", magalu: "Magalu", shopee: "Shopee" };

const brtDia = (ms: number) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10);
const inicioBrt = (dia: string) => `${dia}T03:00:00.000Z`;
const somaDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const mediana = (v: number[]) => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const brl = (n: number) => "R$ " + Math.round(n).toLocaleString("pt-BR");

async function tudo<T>(db: SupabaseClient, tabela: string, colunas: string, filtro: (q: ReturnType<ReturnType<SupabaseClient["from"]>["select"]>) => unknown): Promise<T[]> {
  const out: T[] = [];
  for (let de = 0; de < 20000; de += 1000) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q = filtro(db.from(tabela).select(colunas)) as any;
    const { data, error } = await q.range(de, de + 999);
    if (error) throw new Error(`${tabela}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET não configurado" }, { status: 503 });
  if (request.headers.get("x-cron-secret") !== secret) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY não configurado" }, { status: 503 });
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const hoje = brtDia(Date.now()), ontem = somaDias(hoje, -1), anteontem = somaDias(hoje, -2);
  const alertas: string[] = [];
  // 16/12 (Bruno): leitura atrasada e link barrado vão como URGENTE (saem na hora), o resto no resumo das 12h
  const urgentes: string[] = [];

  // (1) e (2) posts de ontem na geral, por loja
  type Fila = { status: string; offer: { platform: string | null } | null };
  const fila = await tudo<Fila>(db, "publication_queue", "status, offer:offers(platform)", (q) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (q as any).contains("campaign_ids", [GERAL_MATERNAS]).gte("created_at", inicioBrt(ontem)).lt("created_at", inicioBrt(hoje)));
  const postados = fila.filter((f) => f.status === "published");
  const erros = fila.filter((f) => f.status === "error").length;
  const porLoja: Record<string, number> = {};
  for (const f of postados) { const p = f.offer?.platform || "outro"; porLoja[p] = (porLoja[p] || 0) + 1; }
  const total = postados.length;
  if (total < 20) alertas.push(`Geral postou só ${total} vezes ontem (${ontem}).`);
  else for (const loja of Object.keys(COTA)) {
    const n = porLoja[loja] || 0, esperado = Math.round(total * COTA[loja]);
    if (n < esperado * 0.5) alertas.push(`${NOME[loja]}: ${n} posts ontem na geral, a cota era perto de ${esperado} (de ${total}).`);
  }
  // 16/12: posts barrados por link errado (conferir-link.ts) ontem
  const { data: errLink } = await db.from("publication_queue").select("id").eq("status", "error").like("error_message", "link não confere%").gte("created_at", inicioBrt(ontem)).lt("created_at", inicioBrt(hoje));
  const nLink = (errLink ?? []).length;
  if (nLink >= 3) urgentes.push(`${nLink} posts barrados ontem por link errado (sem a nossa marca ou sem produto). Chamar a Garimpeira.`);
  if (fila.length && erros / fila.length > 0.1) alertas.push(`${erros} de ${fila.length} posts da geral deram erro de envio ontem.`);

  // (3) leitura de venda atrasada
  const horasDesde = (iso: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 3600_000 : Infinity);
  const sync: Record<string, string | null> = {};
  for (const fonte of ["ml", "shopee"]) {
    const { data } = await db.from("affiliate_sales").select("synced_at").eq("source", fonte).order("synced_at", { ascending: false }).limit(1);
    sync[fonte] = (data?.[0] as { synced_at: string } | undefined)?.synced_at ?? null;
    if (horasDesde(sync[fonte]) > 20) urgentes.push(`Venda do ${NOME[fonte]} sem leitura desde ${sync[fonte] ? brtDia(Date.parse(sync[fonte]!)) : "nunca"} (login caiu ou conta errada).`);
  }
  const { data: amz } = await db.from("afiliado_etiquetas_diario").select("dia").eq("fonte", "amazon").eq("tag", "manualdorec0c-20").order("dia", { ascending: false }).limit(1);
  const amzDia = (amz?.[0] as { dia: string } | undefined)?.dia ?? null;
  if (!amzDia || amzDia < somaDias(hoje, -3)) urgentes.push(`Venda da Amazon parada em ${amzDia ?? "nunca"} (abrir o Chrome do Manual logado nos Associados).`);

  // (3b) lojas lidas pelo Chrome do Manual (tarefa diária vendas-lojas-sync): 3 dias sem leitura = avisar
  for (const [fonte, nome] of [["magalu", "Magalu"], ["natura", "Natura"]] as const) {
    const { data } = await db.from("affiliate_sales").select("synced_at").eq("source", fonte).order("synced_at", { ascending: false }).limit(1);
    sync[fonte] = (data?.[0] as { synced_at: string } | undefined)?.synced_at ?? null;
    if (horasDesde(sync[fonte]) > 72) urgentes.push(`Venda da ${nome} sem leitura desde ${sync[fonte] ? brtDia(Date.parse(sync[fonte]!)) : "nunca"} (Chrome do Manual fechado ou deslogado).`);
  }
  const { data: aw } = await db.from("afiliado_etiquetas_diario").select("dia").eq("fonte", "awin").order("dia", { ascending: false }).limit(1);
  sync.awin = (aw?.[0] as { dia: string } | undefined)?.dia ?? null;
  if (!sync.awin || sync.awin < somaDias(hoje, -3)) urgentes.push(`Awin sem leitura desde ${sync.awin ?? "nunca"}.`);

  // (4) venda de anteontem contra a mediana do mesmo dia da semana (4 semanas antes)
  const desde = somaDias(anteontem, -28);
  type Venda = { source: string; sold_at: string; commission: number | null; status: string | null };
  const vendas = await tudo<Venda>(db, "affiliate_sales", "source, sold_at, commission, status", (q) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (q as any).in("source", ["ml", "shopee"]).gte("sold_at", inicioBrt(desde)).lt("sold_at", inicioBrt(ontem)));
  const porDia: Record<string, Record<string, number>> = { ml: {}, shopee: {}, amazon: {} };
  for (const v of vendas) {
    if (v.status === "CANCELLED") continue;
    const d = brtDia(Date.parse(v.sold_at));
    porDia[v.source][d] = (porDia[v.source][d] || 0) + (Number(v.commission) || 0);
  }
  const { data: amzDias } = await db.from("afiliado_etiquetas_diario").select("dia, comissao").eq("fonte", "amazon").eq("tag", "manualdorec0c-20").gte("dia", desde).lte("dia", anteontem);
  for (const a of (amzDias ?? []) as { dia: string; comissao: number }[]) porDia.amazon[a.dia] = Number(a.comissao) || 0;
  const resumoVenda: Record<string, { dia: number | null; mediana: number }> = {};
  for (const fonte of ["ml", "shopee", "amazon"]) {
    const base = [7, 14, 21, 28].map((n) => porDia[fonte][somaDias(anteontem, -n)]).filter((x) => x != null) as number[];
    const med = mediana(base);
    const temDia = fonte !== "amazon" || (amzDia != null && amzDia >= anteontem);
    const valor = temDia ? porDia[fonte][anteontem] ?? 0 : null;
    resumoVenda[fonte] = { dia: valor, mediana: med };
    if (valor != null && base.length >= 3 && med >= 30 && valor < med * 0.5)
      alertas.push(`${NOME[fonte] ?? "Amazon"}: ${brl(valor)} de comissão em ${anteontem}, metade ou menos do normal desse dia da semana (${brl(med)}).`);
  }

  // (5) 16/12: corte automático de produto sem venda (corte-sem-venda.ts)
  let corte: { cortados: { titulo: string; posts: number; loja: string }[]; liberados: number } = { cortados: [], liberados: 0 };
  if (CORTE_LIGADO) {
    try { corte = await corteSemVenda(db, true); } catch (e) { alertas.push(`Corte de produto sem venda falhou: ${e instanceof Error ? e.message : e}`); }
    if (corte.cortados.length) alertas.push(`Tirei por 30 dias ${corte.cortados.length} produto(s) postado(s) 3x ou mais em 14 dias sem venda: ${corte.cortados.slice(0, 5).map((c) => c.titulo.slice(0, 40) + " (" + c.posts + "x)").join("; ")}. A vaga vai pro próximo da fila.`);
  }

  return NextResponse.json({ hoje, ontem, anteontem, alertas, urgentes, corte, posts: { total, porLoja, erros }, sync: { ...sync, amazon: amzDia }, venda: resumoVenda });
}
