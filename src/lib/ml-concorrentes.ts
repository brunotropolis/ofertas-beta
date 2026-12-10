/**
 * Mercado Livre sem o PC (10/Dez, Bruno: "manda ver no 1 e 2"). O ML barra o servidor na lista de ofertas, mas deixa
 * abrir a vitrine do link meli.la, que já traz título, preço e foto. Então: pega o que os grupos concorrentes postaram
 * (monitor_msgs, gravado de hora em hora pelo servidor), abre o link, troca pelo NOSSO e manda pro /api/ingest.
 * Texto, foto e link do concorrente nunca são usados: título, preço e foto vêm sempre do ML.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { gerarLinksMl } from "@/lib/encurtar";
import { foraDoPerfil, SINAL_BEBE, ELETRONICO } from "@/lib/regras-perfil";
import { carregarBloqueios, motivoBloqueio } from "@/lib/bloqueados";
import { categoriaDe, foraDasRegras, lerRegras, type RegrasCampanha } from "@/lib/regras-campanha";

// ordem importa: bebê primeiro; o que sobra tenta Mãe e depois Lar. max = ofertas novas por rodada (1 por hora)
const DESTINOS = [
  { slug: "ofertas-maternas", perfil: "8e8332fa-ebd8-41d5-948f-21bb6cd27a97", campanha: "c3fa658f-fb1d-4a65-a978-3576506e62a0", max: 12, precoMax: 1500, exigeCategoria: false },
  { slug: "ofertas-mae", perfil: "aa6b7dcb-11c6-4e8f-bcab-5965ec51462d", campanha: "ef8ac9bc-12eb-4a29-bc52-1514eff658ba", max: 8, precoMax: 250, exigeCategoria: true },
  { slug: "ofertas-lar", perfil: "9b2a012e-4d44-41b3-8f1c-896c55c57d18", campanha: "6ce489b0-dcfe-4726-a4a8-83eb6ba7ca21", max: 8, precoMax: 250, exigeCategoria: true },
];
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const MAX_LEITURAS = 60; // páginas do ML abertas por rodada

export type ProdutoMl = { id: string; url: string; titulo: string; preco: number; desconto: number | null; nota: number | null; imagem: string };

/** lê o produto em destaque da vitrine (/social/...) aberta por um meli.la */
export function lerVitrine(html: string): ProdutoMl | null {
  const og = html.match(/og:title"\s+content="([^"]*?) - R\$ ([\d.]+(?:,\d{1,2})?)"/);
  const i = html.indexOf('"polycards":[{');
  if (!og || i < 0) return null;
  const resto = html.slice(i, i + 12000);
  const fim = resto.indexOf('"unique_id"', resto.indexOf('"unique_id"') + 20);
  const card = fim > 0 ? resto.slice(0, fim) : resto;
  if (/"cbt"|\bCBT\b|compra internacional|envio internacional/i.test(card)) return null; // compra internacional nunca (Bruno, 26/Nov)
  const u = card.match(/"url":"([^"]+)"/)?.[1]?.replace(/\\u002F/g, "/").replace(/^https?:\/\//, "").split(/[?#]/)[0];
  const foto = card.match(/"pictures":\[\{"id":"([^"]+)"/)?.[1];
  const id = u?.match(/\/(MLBU?\d{6,})/)?.[1] ?? (u?.match(/MLB-(\d{6,})/)?.[1] ? "MLB" + u.match(/MLB-(\d{6,})/)![1] : null);
  if (!u || !foto || !id || !/mercadolivre\.com\.br\//.test(u)) return null;
  const preco = Number(og[2].replace(/\./g, "").replace(",", "."));
  const prc = Number(card.match(/"prc":([\d.]+)/)?.[1] ?? NaN);
  // o preço do título e o do cartão têm que falar do mesmo produto
  if (!(preco > 0) || (Number.isFinite(prc) && Math.abs(prc - preco) / preco > 0.4)) return null;
  const desc = Number(card.match(/"prc_disc_pct":(\d+)/)?.[1] ?? 0);
  const titulo = og[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").trim();
  return { id, url: "https://" + u, titulo, preco, desconto: desc > 0 && desc < 95 ? desc : null,
    nota: Number(card.match(/"reviews_rating":([\d.]+)/)?.[1] ?? 0) || null, imagem: `https://http2.mlstatic.com/D_${foto}-O.jpg` };
}

async function abrir(link: string): Promise<ProdutoMl | null> {
  try {
    const r = await fetch(link, { headers: { "user-agent": UA }, redirect: "follow", signal: AbortSignal.timeout(15000) });
    if (!/\/social\//.test(r.url)) return null;
    return lerVitrine(await r.text());
  } catch { return null; }
}

type Msg = { grupo_jid: string; texto: string | null; links: string[] | null };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function mlDosConcorrentes(db: SupabaseClient<any>, opts: { minutos: number; ingestUrl: string; segredo: string; simular?: boolean }) {
  const desde = new Date(Date.now() - opts.minutos * 60_000).toISOString();
  const msgs: Msg[] = [];
  for (let de = 0; de < 6000; de += 1000) {
    const { data, error } = await db.from("monitor_msgs").select("grupo_jid, texto, links").gte("criado_em", desde)
      .gte("enviado_em", new Date(Date.now() - 6 * 3600_000).toISOString()).order("id").range(de, de + 999);
    if (error) throw new Error("monitor_msgs: " + error.message);
    msgs.push(...((data ?? []) as Msg[]));
    if (!data || data.length < 1000) break;
  }
  const [bloqueios, { data: camps }] = await Promise.all([carregarBloqueios(db), db.from("campaigns").select("id, regras").in("id", DESTINOS.map((d) => d.campanha))]);
  const regras = new Map<string, RegrasCampanha | null>(((camps ?? []) as { id: string; regras: unknown }[]).map((c) => [c.id, lerRegras(c.regras)]));

  /** por que este título não serve pro destino (null = serve) */
  const barra = (d: (typeof DESTINOS)[number], titulo: string, preco?: number): string | null => {
    const o = { title: titulo, platform: "ml", price_current: preco ?? null, url: "", affiliate_url: "" };
    const fora = foraDoPerfil(d.perfil, titulo) ?? motivoBloqueio(bloqueios, d.perfil, o);
    if (fora) return String(fora);
    const R = regras.get(d.campanha);
    if (R && foraDasRegras(R, o)) return "fora das regras da campanha";
    // aqui o filtro é mais duro que o do grupo: concorrente posta de tudo, então só entra o que é claramente do tema
    if (d.slug === "ofertas-maternas" && (/carro el[eé]trico|moto el[eé]trica|splash/i.test(titulo) || !SINAL_BEBE.test(titulo) || (ELETRONICO.test(titulo) && !/bab[aá] eletr|beb[eê]/i.test(titulo)))) return "não é de bebê";
    if (d.exigeCategoria && R) {
      const c = categoriaDe(R, o);
      if (!c || c.meta === 0) return "sem categoria"; // meta 0 = Bruno não quer no grupo
    }
    return null;
  };

  // 1) um link de ML por mensagem, com preço, sem ser lista de cupom; quem apareceu em mais grupos vai primeiro
  const vistos = new Map<string, { grupos: Set<string>; linhas: string[] }>();
  for (const m of msgs) {
    const t = m.texto ?? "";
    const ml = [...new Set((m.links ?? []).filter((l) => /^https?:\/\/meli\.la\//i.test(l)))];
    if (ml.length !== 1 || !/R\$/.test(t) || /cupo(m|ns) (mercado|ativo|do dia|liberad)|resgate/i.test(t.slice(0, 120))) continue;
    const v = vistos.get(ml[0]) ?? { grupos: new Set<string>(), linhas: t.split("\n").map((l) => l.replace(/[*_~>]/g, "").trim()).filter((l) => l.length >= 15 && !/https?:|R\$/.test(l)).slice(0, 4) };
    v.grupos.add(m.grupo_jid);
    vistos.set(ml[0], v);
  }
  const cont: Record<string, number> = {};
  const soma = (k: string) => { cont[k] = (cont[k] ?? 0) + 1; };
  // pré-filtro pelo texto do post (só pra não abrir página à toa; quem decide é o título do ML)
  const fila = [...vistos.entries()].map(([link, v]) => ({ link, n: v.grupos.size, d: DESTINOS.find((d) => v.linhas.some((l) => !barra(d, l))) }))
    .filter((x) => x.d).sort((a, b) => b.n - a.n);

  // 2) abre as páginas (4 por vez), sem deixar um destino comer todas as leituras
  const porDestino = new Map(DESTINOS.map((d) => [d.slug, 0]));
  const leituras = fila.filter((x) => { const k = porDestino.get(x.d!.slug)! + 1; porDestino.set(x.d!.slug, k); return k <= x.d!.max * 2 + 4; }).slice(0, MAX_LEITURAS);
  const lidos: { p: ProdutoMl; n: number }[] = [];
  for (let i = 0; i < leituras.length; i += 4) {
    const lote = await Promise.all(leituras.slice(i, i + 4).map(async (x) => ({ p: await abrir(x.link), n: x.n })));
    for (const x of lote) if (x.p) lidos.push({ p: x.p, n: x.n }); else soma("nao_leu");
  }

  // 3) confere pelo título oficial do ML e separa por grupo
  const escolhidos: { p: ProdutoMl; n: number; d: (typeof DESTINOS)[number] }[] = [];
  const ids = new Set<string>(), qtd = new Map<string, number>();
  for (const x of lidos.sort((a, b) => b.n - a.n)) {
    if (ids.has(x.p.id)) continue;
    if (x.p.preco < 8 || (x.p.nota != null && x.p.nota < 4.3)) { soma("preco_ou_nota"); continue; }
    const d = DESTINOS.find((d) => x.p.preco <= d.precoMax && !barra(d, x.p.titulo, x.p.preco));
    if (!d) { soma("fora_dos_grupos"); continue; }
    if ((qtd.get(d.slug) ?? 0) >= d.max) { soma("teto_da_rodada"); continue; }
    ids.add(x.p.id); qtd.set(d.slug, (qtd.get(d.slug) ?? 0) + 1); escolhidos.push({ ...x, d });
  }

  // 4) nosso link + ingest
  const links = opts.simular ? new Map<string, string>() : await gerarLinksMl(escolhidos.map((x) => x.p.url));
  for (const x of escolhidos) {
    if (opts.simular) continue;
    const link = links.get(x.p.url);
    if (!link) { soma("sem_link"); continue; }
    try {
      const r = await fetch(opts.ingestUrl, { method: "POST", headers: { "content-type": "application/json", "x-ingest-secret": opts.segredo }, signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ source: "auto", source_ref: "ml_" + x.p.id, source_channel: "concorrentes", platform: "ml", kind: "produto", perfil: x.d.slug,
          url: link, affiliate_url: link, title: x.p.titulo.slice(0, 500), image_url: x.p.imagem, price_current: x.p.preco, discount_pct: x.p.desconto,
          price_original: x.p.desconto ? Math.round((x.p.preco / (1 - x.p.desconto / 100)) * 100) / 100 : null,
          promo_meta: { origem: "concorrentes", grupos: x.n, ...(x.p.nota ? { rating: x.p.nota } : {}) } }) });
      const j = await r.json().catch(() => ({}));
      soma(!r.ok ? "erro_ingest" : j.deduped ? "repetido" : j.skipped ? "recusado" : "novo_" + x.d.slug);
    } catch { soma("erro_ingest"); }
  }
  return { mensagens: msgs.length, links: vistos.size, candidatos: fila.length, abertos: leituras.length, lidos: lidos.length, escolhidos: Object.fromEntries(qtd), resultado: cont,
    ...(opts.simular ? { amostra: escolhidos.map((x) => `${x.d.slug} | ${x.n} grupo(s) | R$ ${x.p.preco} | ${x.p.titulo}`) } : {}) };
}
