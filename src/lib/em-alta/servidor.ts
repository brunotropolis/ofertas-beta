// Aba "Em alta" (01/12): o que roda no servidor.
//  - gravar(): recebe a lista de uma fonte (coletor do PC ou daqui) e grava em public.em_alta (1 linha por item/dia)
//  - shopeeMaisVendidos(): API de afiliado da Shopee (productOfferV2 por palavra, ordenado por vendidos)
//  - mlTendencias(): API oficial de tendências do ML (precisa token do app de desenvolvedor: ML_APP_ID/ML_APP_SECRET)
//  - cruzar(): marca "subindo no Google" (termo que sobe no Google e existe como produto nas lojas), dá nota (score)
//    e acha a oferta pronta (Amazon ou Shopee, com link de afiliado) pros termos mais fortes.
// Nada aqui posta: a aba só sugere, o Bruno escolhe o que vai pra fila.
import crypto from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import SEGS from "./segmentos.json";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = SupabaseClient<any>;
export type Segmento = { nome: string; ml_categorias: string[]; amazon: string[]; google: { cat: number; seeds: string[] }; shopee: string[]; ml_tag: string };
export const SEGMENTOS = SEGS as Record<string, Segmento>;
export const TAG_AMAZON = "manualdorec0c-20";

export type Item = {
  tipo: "termo" | "produto"; chave: string; lista?: string; posicao?: number | null; termo?: string | null; titulo?: string | null;
  plataforma?: string | null; url?: string | null; afiliado_url?: string | null; imagem?: string | null; preco?: number | null;
  preco_de?: number | null; variacao?: string | null; vendidos?: number | null; nota?: number | null; extra?: Record<string, unknown> | null;
};

export const hojeBRT = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const txt = (v: unknown, n = 500) => (v == null ? null : String(v).slice(0, n));

/** grava a lista de uma fonte no dia de hoje. lista "*" = o coletor manda várias listas juntas (cada item traz a sua). */
export async function gravar(db: DB, perfil: string, fonte: string, lista: string, itens: Item[], erro?: string | null) {
  const dia = hojeBRT();
  const linhas = itens.filter((i) => i && i.chave).slice(0, 300).map((i) => ({
    perfil, dia, fonte, lista: txt(i.lista && lista === "*" ? i.lista : lista, 30), tipo: i.tipo === "termo" ? "termo" : "produto",
    chave: txt(i.chave, 200)!.toLowerCase(), posicao: num(i.posicao), termo: txt(i.termo, 200), titulo: txt(i.titulo), plataforma: txt(i.plataforma, 20),
    url: txt(i.url, 2048), afiliado_url: txt(i.afiliado_url, 2048), imagem: txt(i.imagem, 2048), preco: num(i.preco), preco_de: num(i.preco_de),
    variacao: txt(i.variacao, 40), vendidos: num(i.vendidos) == null ? null : Math.round(num(i.vendidos)!), nota: num(i.nota), extra: i.extra ?? null, coletado_em: new Date().toISOString(),
  }));
  // dedup dentro do lote (mesma chave na mesma lista)
  const vistos = new Set<string>();
  const unicas = linhas.filter((l) => { const k = `${l.lista}|${l.chave}`; if (vistos.has(k)) return false; vistos.add(k); return true; });
  if (unicas.length) {
    const { error } = await db.from("em_alta").upsert(unicas, { onConflict: "perfil,dia,fonte,lista,chave" });
    if (error) throw new Error(error.message);
  }
  // o que sumiu da lista de hoje sai (menos o que o Bruno já mandou pra fila)
  const listas = [...new Set(unicas.map((l) => l.lista))];
  for (const l of listas) {
    const chaves = unicas.filter((u) => u.lista === l).map((u) => u.chave);
    const { data: velhas } = await db.from("em_alta").select("id, chave").eq("perfil", perfil).eq("dia", dia).eq("fonte", fonte).eq("lista", l).is("na_fila_em", null);
    const fora = (velhas ?? []).filter((v: { chave: string }) => !chaves.includes(v.chave)).map((v: { id: string }) => v.id);
    if (fora.length) await db.from("em_alta").delete().in("id", fora);
  }
  await db.from("em_alta_status").upsert({ perfil, fonte: lista === "*" ? fonte : `${fonte}:${lista}`, ok: !erro || unicas.length > 0, itens: unicas.length, erro: erro ? String(erro).slice(0, 500) : null, rodou_em: new Date().toISOString() }, { onConflict: "perfil,fonte" });
  return unicas.length;
}

// ---------------- Shopee ----------------
type NoShopee = { itemId: number; shopId: number; productName: string; imageUrl: string; priceMin: string; priceMax: string; sales: number; ratingStar: string; priceDiscountRate: number; offerLink: string; productLink: string };
export async function shopeeBusca(keyword: string, limit = 10): Promise<NoShopee[]> {
  const appId = process.env.SHOPEE_APP_ID, secret = process.env.SHOPEE_APP_SECRET;
  if (!appId || !secret) throw new Error("SHOPEE_APP_ID/SECRET ausentes");
  // sortType 2 = mais vendidos. A API devolve "System Error [10000]" de vez em quando na mesma consulta: tenta de novo.
  const body = JSON.stringify({ query: `{productOfferV2(keyword:${JSON.stringify(keyword)},sortType:2,limit:${limit}){nodes{itemId shopId productName imageUrl priceMin priceMax sales ratingStar priceDiscountRate offerLink productLink}}}` });
  let ultimo = "";
  for (let t = 0; t < 4; t++) {
    if (t) await new Promise((r) => setTimeout(r, 800 * t));
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHash("sha256").update(`${appId}${ts}${body}${secret}`).digest("hex");
    const r = await fetch("https://open-api.affiliate.shopee.com.br/graphql", {
      method: "POST", headers: { "content-type": "application/json", authorization: `SHA256 Credential=${appId},Timestamp=${ts},Signature=${sig}` }, body, signal: AbortSignal.timeout(10000),
    });
    const j = await r.json().catch(() => ({}));
    if (!j?.errors?.length && j?.data?.productOfferV2) return j.data.productOfferV2.nodes ?? [];
    ultimo = JSON.stringify(j?.errors ?? j).slice(0, 150);
  }
  throw new Error("Shopee: " + ultimo);
}
const itemShopee = (n: NoShopee, pos: number, extra: Record<string, unknown>): Item => {
  const preco = num(n.priceMin), max = num(n.priceMax);
  return {
    tipo: "produto", chave: `${n.shopId}.${n.itemId}`, posicao: pos, titulo: n.productName, plataforma: "shopee", url: n.productLink, afiliado_url: n.offerLink,
    imagem: n.imageUrl, preco, preco_de: n.priceDiscountRate && preco ? Math.round((preco / (1 - n.priceDiscountRate / 100)) * 100) / 100 : null,
    vendidos: n.sales, nota: num(n.ratingStar), extra: { ...extra, preco_max: max && preco && max > preco * 1.05 ? max : null },
  };
};
export async function shopeeMaisVendidos(seg: Segmento): Promise<Item[]> {
  const todos: (NoShopee & { kw: string })[] = [];
  const erros: string[] = [];
  for (const kw of seg.shopee) {
    try { (await shopeeBusca(kw, 15)).forEach((n) => todos.push({ ...n, kw })); } catch (e) { erros.push(`${kw}: ${(e as Error).message}`); }
    await new Promise((r) => setTimeout(r, 400));
  }
  if (!todos.length && erros.length) throw new Error(erros.join("; "));
  const vistos = new Set<string>();
  return todos.sort((a, b) => (b.sales || 0) - (a.sales || 0))
    .filter((n) => { const k = `${n.shopId}.${n.itemId}`; if (vistos.has(k)) return false; vistos.add(k); return true; })
    .slice(0, 40).map((n, i) => itemShopee(n, i + 1, { busca: n.kw }));
}

// ---------------- Amazon (Creators API: busca por palavra pra achar a oferta de um termo) ----------------
let amzTok: { t: string; ate: number } | null = null;
async function amazonToken() {
  if (amzTok && amzTok.ate > Date.now()) return amzTok.t;
  const r = await fetch("https://api.amazon.com/auth/o2/token", { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ grant_type: "client_credentials", client_id: process.env.AMAZON_ACCESS_KEY, client_secret: process.env.AMAZON_SECRET_KEY, scope: "creatorsapi::default" }) });
  const j = await r.json();
  if (!j.access_token) throw new Error("Amazon token: " + JSON.stringify(j).slice(0, 100));
  amzTok = { t: j.access_token, ate: Date.now() + 50 * 60e3 };
  return amzTok.t;
}
export async function amazonBusca(keyword: string): Promise<Item | null> {
  const tok = await amazonToken();
  const r = await fetch("https://creatorsapi.amazon/catalog/v1/searchItems", { method: "POST", signal: AbortSignal.timeout(10000),
    headers: { "content-type": "application/json", Authorization: "Bearer " + tok, "x-marketplace": "www.amazon.com.br" },
    body: JSON.stringify({ itemPage: 1, sortBy: "Relevance", keywords: keyword, partnerTag: process.env.AMAZON_PARTNER_TAG || TAG_AMAZON, marketplace: "www.amazon.com.br",
      resources: ["itemInfo.title", "offersV2.listings.price", "offersV2.listings.availability", "images.primary.large", "customerReviews.starRating", "customerReviews.count"] }) });
  const j = await r.json().catch(() => ({}));
  for (const it of j.searchResult?.items ?? []) {
    const l = (it.offersV2?.listings || []).find((x: { isBuyBoxWinner?: boolean }) => x.isBuyBoxWinner) || (it.offersV2?.listings || [])[0];
    const preco = l?.price?.money?.amount, de = l?.price?.savingBasis?.money?.amount;
    if (!preco || l?.availability?.type === "OUT_OF_STOCK" || !it.images?.primary?.large?.url) continue;
    const url = `https://www.amazon.com.br/dp/${it.asin}`;
    return { tipo: "produto", chave: it.asin, titulo: it.itemInfo?.title?.displayValue, plataforma: "amazon", url, afiliado_url: `${url}?tag=${TAG_AMAZON}`,
      imagem: it.images.primary.large.url, preco, preco_de: de && de > preco ? de : null, nota: it.customerReviews?.starRating?.value ?? null, extra: { avaliacoes: it.customerReviews?.count ?? null } };
  }
  return null;
}

// ---------------- Mercado Livre: tendências (API oficial) ----------------
let mlTok: { t: string; ate: number } | null = null;
async function mlToken(): Promise<string | null> {
  if (mlTok && mlTok.ate > Date.now()) return mlTok.t;
  const id = process.env.ML_APP_ID, secret = process.env.ML_APP_SECRET;
  if (!id || !secret) return null;
  const r = await fetch("https://api.mercadolibre.com/oauth/token", { method: "POST", signal: AbortSignal.timeout(8000),
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }) });
  const j = await r.json();
  if (!j.access_token) throw new Error("ML token: " + JSON.stringify(j).slice(0, 120));
  mlTok = { t: j.access_token, ate: Date.now() + ((j.expires_in || 21600) - 300) * 1000 };
  return mlTok.t;
}
export async function mlTendencias(seg: Segmento): Promise<Item[] | null> {
  const tok = await mlToken();
  if (!tok) return null; // sem app configurado: a fonte ML fica só com os mais vendidos do coletor do PC
  const out: Item[] = [];
  for (const cat of seg.ml_categorias) {
    const r = await fetch(`https://api.mercadolibre.com/trends/MLB/${cat}`, { headers: { Authorization: "Bearer " + tok }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`ML trends ${cat}: ${r.status}`);
    ((await r.json()) as { keyword: string; url: string }[]).slice(0, 30).forEach((k, i) =>
      out.push({ tipo: "termo", chave: k.keyword.toLowerCase(), posicao: i + 1, termo: k.keyword, extra: { categoria: cat, url_busca: k.url } }));
  }
  return out;
}

// ---------------- cruzamento ----------------
const PARADAS = new Set(["de", "da", "do", "das", "dos", "para", "pra", "com", "sem", "e", "o", "a", "os", "as", "em", "no", "na", "kit", "the", "um", "uma", "como", "que", "qual", "melhor", "preço", "preco", "comprar", "onde", "black", "friday"]);
export const norm = (s: string | null | undefined) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const tokens = (s: string | null | undefined) => norm(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !PARADAS.has(t));
/** o termo "bate" com o título quando as palavras fortes do termo (até 3, mínimo 2) aparecem todas no título */
export function bate(termo: string, titulo: string | null | undefined) {
  const ts = tokens(termo).slice(0, 3);
  // 1 palavra só ("fralda black friday" vira "fralda") marcaria a categoria inteira: precisa de 2+ palavras fortes
  if (ts.length < 2) return false;
  const tt = new Set(tokens(titulo));
  return ts.every((t) => tt.has(t) || [...tt].some((x) => x.length > 4 && (x.startsWith(t) || t.startsWith(x))));
}

type Linha = Item & { id: string; fonte: string; lista: string; subindo_google: boolean; score: number; extra: Record<string, unknown> | null };

export async function cruzar(db: DB, perfil: string, opts: { ofertas?: number } = {}) {
  const dia = hojeBRT();
  const { data } = await db.from("em_alta").select("*").eq("perfil", perfil).eq("dia", dia).limit(2000);
  const linhas = (data ?? []) as Linha[];
  const google = linhas.filter((l) => l.fonte === "google");
  const produtos = linhas.filter((l) => l.tipo === "produto");
  const termosML = linhas.filter((l) => l.fonte === "ml" && l.tipo === "termo");
  const updates: { id: string; subindo_google: boolean; score: number; extra: Record<string, unknown> | null }[] = [];

  for (const p of produtos) {
    const g = google.find((t) => bate(t.termo || "", p.titulo));
    const outras = produtos.filter((o) => o.fonte !== p.fonte && tokens(o.titulo).slice(0, 4).filter((t) => tokens(p.titulo).includes(t)).length >= 3).length;
    const base = Math.max(0, 50 - (p.posicao ?? 50));
    const score = base + (g ? 40 : 0) + (outras ? 15 : 0) + (p.lista === "em_alta" ? 5 : 0);
    updates.push({ id: p.id, subindo_google: !!g, score, extra: { ...(p.extra || {}), termo_google: g?.termo ?? null, em_outra_loja: outras > 0 } });
  }
  for (const t of [...google, ...termosML]) {
    const prodBate = produtos.find((p) => bate(t.termo || "", p.titulo));
    const noGoogle = t.fonte === "google" || google.some((g) => bate(g.termo || "", t.termo) || bate(t.termo || "", g.termo));
    const v = Number((t.extra as { valor?: number } | null)?.valor) || 0;
    const base = t.fonte === "google" ? 30 + Math.min(40, Math.round(Math.log10(Math.max(v, 1)) * 12)) : Math.max(0, 45 - (t.posicao ?? 45));
    const sub = noGoogle && (t.fonte !== "google" || !!prodBate);
    updates.push({ id: t.id, subindo_google: sub, score: base + (prodBate ? 20 : 0) + (sub && t.fonte !== "google" ? 25 : 0), extra: { ...(t.extra || {}), produto_na_loja: prodBate ? { fonte: prodBate.fonte, titulo: prodBate.titulo } : null } });
  }
  for (const u of updates) await db.from("em_alta").update({ subindo_google: u.subindo_google, score: u.score, extra: u.extra }).eq("id", u.id);

  // oferta pronta pros termos mais fortes que ainda não têm (busca na Amazon e na Shopee, fica a de melhor encaixe)
  const sc = new Map(updates.map((u) => [u.id, u.score]));
  const semOferta = [...google, ...termosML].filter((t) => !t.afiliado_url).sort((a, b) => (sc.get(b.id) ?? 0) - (sc.get(a.id) ?? 0)).slice(0, opts.ofertas ?? 20);
  let achadas = 0;
  for (const t of semOferta) {
    const termo = t.termo || t.chave;
    const [amz, shp] = await Promise.all([
      amazonBusca(termo).catch(() => null),
      shopeeBusca(termo, 5).then((ns) => ns.find((n) => bate(termo, n.productName)) ?? null).catch(() => null),
    ]);
    const amzOk = amz && bate(termo, amz.titulo) ? amz : null;
    const shpItem = shp ? itemShopee(shp, 1, {}) : null;
    const escolha = amzOk ?? shpItem ?? amz; // Amazon que bate > Shopee que bate > Amazon do jeito que veio
    if (!escolha) continue;
    achadas++;
    await db.from("em_alta").update({
      titulo: escolha.titulo, plataforma: escolha.plataforma, url: escolha.url, afiliado_url: escolha.afiliado_url, imagem: escolha.imagem, preco: escolha.preco, preco_de: escolha.preco_de, nota: escolha.nota,
      extra: { ...((updates.find((u) => u.id === t.id)?.extra) || t.extra || {}), oferta_encaixe: escolha === amz && !amzOk ? "aproximado" : "bate", alternativa: escolha === amzOk && shpItem ? { plataforma: "shopee", url: shpItem.afiliado_url, preco: shpItem.preco, titulo: shpItem.titulo } : null },
    }).eq("id", t.id);
    await new Promise((r) => setTimeout(r, 300));
  }
  return { produtos: produtos.length, termos: google.length + termosML.length, subindo: updates.filter((u) => u.subindo_google).length, ofertas: achadas };
}
