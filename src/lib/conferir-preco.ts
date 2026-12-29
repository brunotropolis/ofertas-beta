// 18/Nov (Bruno: "não podemos mais ter esse tipo de erro na hora de postar"): conferência de preço na hora de
// postar, igual o Amazon Refresh já faz na Amazon. Vale pra Shopee (API oficial de afiliado) e Mercado Livre
// (página do produto). Regra:
//  - loja igual ou mais barata (até +3%): posta com o preço da loja (corrige centavos e queda de preço);
//  - loja até 25% mais cara: posta com o PREÇO DA LOJA (o cupom, se houver, continua no post como economia extra);
//  - loja mais de 25% mais cara: a oferta acabou, não posta;
//  - Shopee sem o produto na API: não posta (saiu do ar / esgotou).
//  - ML sem conseguir ler a página: só posta se o preço foi pego há menos de 12h.
//  - Amazon (23/12, Bruno: "manda ver"): preço da API oficial, o mesmo que a página mostra. 24/12: a leitura da página
//    saiu; ela pegava o preço riscado ("De:") no lugar do preço de venda e barraria oferta boa. Sem resposta da API,
//    segue como antes. Oferta montada ou com cupom fica de fora: o preço do post já é menor que o da loja de propósito.
// O preço novo é gravado na oferta (price_current/price_original/discount_pct) e o post sai com ele.
import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { caminhoDaUrl, lerMagalu, pedirLeituraMagalu } from "./magalu";
import { destaqueErradoMl } from "./conferir-link";

type DB = SupabaseClient;

export interface OfertaPreco {
  id: string;
  title?: string | null;
  platform?: string | null;
  kind?: string | null;
  url: string;
  affiliate_url?: string | null;
  price_current: number | null;
  price_original: number | null;
  discount_pct: number | null;
  ai_caption?: string | null;
  created_at?: string | null;
  source?: string | null;
  source_ref?: string | null;
  coupon_code?: string | null;
  promo_meta?: { cupom_anuncio?: string | null; cupom_tela?: string | null; leve?: { cheio: number } | null; aviso?: unknown; exclusiva?: unknown; montada?: unknown; cupom_valor?: unknown } | null;
}

export type ResultadoConferencia =
  | { ok: true; loja: number | null; antes: number | null; mudou: boolean; motivo: string }
  | { ok: false; loja: number | null; antes: number | null; motivo: string };

const UA = {
  "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36",
  "accept-language": "pt-BR,pt;q=0.9",
};
const VARIACAO_MAX = 2.5; // Shopee: maior variação / menor acima disso = preço de isca
const TETO_SUBIDA = 1.25; // acima disso a oferta acabou
const ML_FRESCO_MS = 12 * 3600_000;

const brl = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));

const idsShopee = (u: string) => u.match(/\/product\/(\d+)\/(\d+)/) || u.match(/-i\.(\d+)\.(\d+)/) || u.match(/shopee\.com\.br\/[^/?]+\/(\d+)\/(\d+)/);

/** shopId/itemId: do link, do source_ref ("shp:loja.item") ou seguindo o link curto s.shopee.com.br */
async function shopeeIds(o: OfertaPreco): Promise<RegExpMatchArray | null> {
  for (const u of [o.url, o.affiliate_url]) { const m = u ? idsShopee(u) : null; if (m) return m; }
  const ref = o.source_ref?.match(/^shp:(\d+)\.(\d+)$/);
  if (ref) return ref;
  let u = [o.url, o.affiliate_url].find((x) => x && /s\.shopee\.com\.br/.test(x)) ?? null;
  for (let i = 0; u && i < 6; i++) {
    const r = await fetch(u, { headers: UA, redirect: "manual", signal: AbortSignal.timeout(8000) });
    const loc = r.headers.get("location");
    if (!loc) break;
    u = new URL(loc, u).toString();
    const m = idsShopee(decodeURIComponent(u));
    if (m) return m;
  }
  return null;
}

async function precoShopee(o: OfertaPreco): Promise<{ achou: boolean; preco: number | null; max?: number | null }> {
  const appId = process.env.SHOPEE_APP_ID, secret = process.env.SHOPEE_APP_SECRET;
  if (!appId || !secret) throw new Error("SHOPEE_APP_ID/SECRET ausentes");
  const m = await shopeeIds(o);
  if (!m) throw new Error("link Shopee sem shopId/itemId");
  const body = JSON.stringify({ query: `{productOfferV2(shopId:${+m[1]},itemId:${+m[2]},limit:1){nodes{priceMin priceMax}}}` });
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHash("sha256").update(`${appId}${ts}${body}${secret}`).digest("hex");
  const r = await fetch("https://open-api.affiliate.shopee.com.br/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `SHA256 Credential=${appId},Timestamp=${ts},Signature=${sig}` },
    body, signal: AbortSignal.timeout(8000),
  });
  const j = await r.json();
  if (j?.errors?.length) throw new Error("Shopee API: " + JSON.stringify(j.errors).slice(0, 120));
  const n = j?.data?.productOfferV2?.nodes?.[0];
  if (!n) return { achou: false, preco: null };
  return { achou: true, preco: n.priceMin ? parseFloat(n.priceMin) : null, max: n.priceMax ? parseFloat(n.priceMax) : null };
}

/** preço do ML pela página do produto: og:title "... - R$ 48,90" ou itemprop="price" */
export async function precoML(url: string): Promise<number | null> {
  return (await lerML(url)).preco;
}

type CupomAnuncio = { texto: string; incluso: boolean; final?: boolean };
const reais = (v: number) => `R$ ${v.toFixed(2).replace(/\.00$/, "").replace(".", ",")}`;

/**
 * 24/12: cupom do próprio anúncio ("R$ 100 OFF com Cupom") na página do nosso link. Só o do produto do post: ele é o
 * primeiro cartão e vem marcado card-featured; os outros cartões da página são recomendações, com cupom de outro produto.
 */
export function cupomDoAnuncioML(t: string): CupomAnuncio | null {
  const i = t.indexOf('"polycards":[{');
  if (i < 0) return null;
  const a = t.indexOf('"unique_id"', i);
  const fins = [t.indexOf('"unique_id"', a + 11), t.indexOf('"recommendations":{', i)].filter((x) => x > 0);
  const card = t.slice(i, fins.length ? Math.min(...fins) : i + 6000);
  if (a < 0 || !card.includes("card-featured")) return null;
  const pct = card.match(/"text":"(\d{1,2})% OFF com Cupom"/i);
  // "discount_label" = o preço mostrado já está com o cupom; em "promotions" o desconto ainda vai sair do preço
  if (pct) return { texto: `${pct[1]}% OFF`, incluso: card.includes(`"discount_label":{"text":"${pct[1]}% OFF com Cupom"`) };
  // 24/12: às vezes o cartão traz o preço final em vez do desconto ("R$ 160 com Cupom")
  const fim = card.match(/"text":"\{(\w+)\} com Cupom","values":\[\{"key":"\1","type":"price","price":\{"value":([\d.]+)/i);
  const atual = Number(card.match(/"current_price":\{"value":([\d.]+)/)?.[1]);
  if (fim && Number(fim[2]) > 0 && Number(fim[2]) < atual) return { texto: reais(Number(fim[2])), incluso: false, final: true };
  const val = card.match(/"text":"\{(\w+)\} OFF com Cupom","values":\[\{"key":"\1","type":"price","price":\{"value":([\d.]+)/i);
  return val && Number(val[2]) > 0 ? { texto: `${reais(Number(val[2]))} OFF`, incluso: false } : null;
}

/** Preço que a pessoa paga com o cupom da tela; null = sem cupom ou o preço mostrado já é o com cupom. */
export function precoComCupomML(loja: number, c: CupomAnuncio | null): number | null {
  if (!c || c.incluso) return null;
  const pct = c.texto.match(/^(\d{1,2})% OFF$/);
  if (pct) return loja * (1 - Number(pct[1]) / 100);
  const v = brl(c.texto.match(/^R\$ ([\d.]+(?:,\d{1,2})?)/)?.[1] ?? "");
  if (!v) return null;
  const final = c.final ? v : loja - v;
  return final > 0 ? final : null;
}

/**
 * 28/12: o preço do canal ("R$ 54,33 cada, adicione apenas 2, cupom de 25% OFF na tela") é verdadeiro com o cupom?
 * Sim se a página mostra o cupom e a conta bate (3%), ou se o post do canal tem até 2h, diz qual é o cupom da tela e o
 * preço não passa do desconto que ele dá. Fora disso vale o preço da página, como antes.
 */
export function precoLeveML(o: OfertaPreco, loja: number, comCupom: number | null): boolean {
  const antes = o.price_current ?? 0;
  if (o.coupon_code || !(antes > 0) || antes > loja * 0.98) return false;
  if (comCupom != null && Math.abs(antes - comCupom) <= antes * 0.03) return true;
  const pct = Number(String(o.promo_meta?.cupom_tela ?? "").match(/(\d{1,2})\s*%/)?.[1] ?? 0);
  const fresco = o.source === "telegram" && Date.now() - Date.parse(o.created_at ?? "") < 2 * 3600_000;
  return fresco && pct > 0 && antes >= loja * (1 - pct / 100) * 0.97;
}

export async function lerML(url: string, titulo?: string | null): Promise<{ preco: number | null; cupom: CupomAnuncio | null }> {
  const r = await fetch(url.split("#")[0], { headers: UA, redirect: "follow", signal: AbortSignal.timeout(10000) });
  if (/account-verification|captcha|login/.test(r.url)) return { preco: null, cupom: null };
  const t = await r.text();
  // anúncio fora do ar: a vitrine abre com outro produto em destaque, e o preço dele não serve
  if (titulo && destaqueErradoMl(t, titulo)) return { preco: null, cupom: null };
  const cupom = cupomDoAnuncioML(t);
  const og = t.match(/og:title"\s+content="[^"]*?- R\$ ([\d.]+(?:,\d{1,2})?)"/);
  if (og) return { preco: brl(og[1]), cupom };
  const ip = t.match(/itemprop="price"\s+content="([\d.]+)"/);
  if (ip) return { preco: Number(ip[1]), cupom };
  return { preco: null, cupom };
}

let tokAmazon: { t: string; ate: number } | null = null;
/** preço e estoque da oferta principal pela API oficial; null = a API não respondeu */
async function apiAmazon(asin: string): Promise<{ preco: number | null; esgotado: boolean } | null> {
  if (!tokAmazon || tokAmazon.ate < Date.now()) {
    const r = await fetch("https://api.amazon.com/auth/o2/token", {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(8000),
      body: JSON.stringify({ grant_type: "client_credentials", client_id: process.env.AMAZON_ACCESS_KEY, client_secret: process.env.AMAZON_SECRET_KEY, scope: "creatorsapi::default" }),
    });
    const t = (await r.json())?.access_token;
    if (!t) return null;
    tokAmazon = { t, ate: Date.now() + 50 * 60_000 };
  }
  const r = await fetch("https://creatorsapi.amazon/catalog/v1/getItems", {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { "content-type": "application/json", authorization: "Bearer " + tokAmazon.t, "x-marketplace": "www.amazon.com.br" },
    body: JSON.stringify({ itemIds: [asin], partnerTag: process.env.AMAZON_PARTNER_TAG || "manualdorec0c-20", marketplace: "www.amazon.com.br",
      resources: ["offersV2.listings.price", "offersV2.listings.availability", "offersV2.listings.isBuyBoxWinner"] }),
  });
  if (!r.ok) return null;
  const it = (await r.json())?.itemsResult?.items?.[0];
  if (!it) return null;
  const ls = (it.offersV2?.listings ?? []) as { isBuyBoxWinner?: boolean; price?: { money?: { amount?: number } }; availability?: { type?: string } }[];
  const l = ls.find((x) => x.isBuyBoxWinner) ?? ls[0];
  return { preco: l?.price?.money?.amount ?? null, esgotado: l?.availability?.type === "OUT_OF_STOCK" };
}
export function asinDaOferta(o: OfertaPreco): string | null {
  for (const u of [o.url, o.affiliate_url]) { const m = u?.match(/amazon\.com\.br\/(?:[^?#]*\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})/i); if (m) return m[1].toUpperCase(); }
  return null;
}
// meli.la (nosso link) abre a página/vitrine com o produto e o og:title traz o preço.
// 26/12 (banheira a R$ 559 no post e R$ 599 na loja): oferta do Telegram guarda em `url` a página do produto, que o ML
// barra pra servidor (account-verification), então o preço nunca era conferido. O nosso link curto vem primeiro. Com
// cupom de código o preço do post já é o preço com cupom, que a página não mostra: segue como antes.
export function urlProdutoML(o: Pick<OfertaPreco, "url" | "affiliate_url" | "coupon_code">): string | null {
  const curto = [o.url, o.affiliate_url].find((u) => u && /meli\.la/.test(u));
  if (curto && !o.coupon_code) return curto;
  return [o.url, o.affiliate_url].find((u) => u && /meli\.la|mercadolivre\.com\.br/.test(u)) ?? null;
}

export async function conferirPrecoAntesDePostar(db: DB, o: OfertaPreco): Promise<ResultadoConferencia> {
  const antes = o.price_current;
  const plat = o.platform;
  if (o.kind === "cupom" || o.promo_meta?.aviso || (plat !== "shopee" && plat !== "ml" && plat !== "magalu" && plat !== "amazon")) {
    return { ok: true, loja: null, antes, mudou: false, motivo: "não confere (cupom/aviso)" };
  }
  const asin = plat === "amazon" ? asinDaOferta(o) : null;
  if (plat === "amazon" && (!asin || o.coupon_code || o.promo_meta?.montada || o.promo_meta?.cupom_valor)) {
    return { ok: true, loja: null, antes, mudou: false, motivo: "não confere (Amazon com cupom, montada ou sem código)" };
  }

  let loja: number | null = null;
  let comCupom: number | null = null; // só ML: preço da loja menos o cupom da tela
  try {
    if (plat === "magalu") {
      // 20/Nov: preço lido pelo Chrome do operador (extensão). Leitura com mais de 12h = pede de novo e só posta com
      // leitura fresca; sem estoque = não posta.
      const c = caminhoDaUrl(o.url ?? "");
      const l = c ? await lerMagalu(db, c.sku) : null;
      if (l && l.disponivel === false) return { ok: false, loja: null, antes, motivo: "produto sem estoque na Magalu" };
      const fresca = l?.lido_em && Date.now() - Date.parse(l.lido_em) < 12 * 3600_000;
      if (!fresca) {
        if (c) await pedirLeituraMagalu(db, c.sku, c.caminho);
        return { ok: false, loja: null, antes, motivo: "esperando o Chrome ler o preço na Magalu" };
      }
      loja = l?.preco ?? null;
    } else if (plat === "shopee") {
      const s = await precoShopee(o);
      if (!s.achou) return { ok: false, loja: null, antes, motivo: "produto não está mais na Shopee (saiu do ar ou esgotou)" };
      // 25/Nov (pente fino: lençol queen "R$ 12,40" no canal dos adultos, era a variação de R$ 12,40 a R$ 41,58):
      // anúncio com variação 2,5x+ mais cara que o preço do post = o preço é de um tamanho/peça menor, não posta.
      if (s.preco && s.max && s.max >= s.preco * VARIACAO_MAX) {
        return { ok: false, loja: s.preco, antes, motivo: `preço é da variação mais barata (R$ ${s.preco} a R$ ${s.max})` };
      }
      loja = s.preco;
    } else if (plat === "amazon") {
      const a = await apiAmazon(asin as string);
      // fica gravado o que a API disse: prova da conferência
      o.promo_meta = { ...(o.promo_meta ?? {}), conferido_amazon: { api: a?.preco ?? null, em: new Date().toISOString() } } as OfertaPreco["promo_meta"];
      await db.from("offers").update({ promo_meta: o.promo_meta }).eq("id", o.id);
      if (a?.esgotado) return { ok: false, loja: null, antes, motivo: "produto esgotado na Amazon" };
      loja = a?.preco ?? null;
    } else {
      const u = urlProdutoML(o);
      const m = u ? await lerML(u, o.title) : { preco: null, cupom: null };
      loja = m.preco;
      comCupom = loja != null ? precoComCupomML(loja, m.cupom) : null;
      // o cupom lido agora manda (o guardado pode ter acabado); cupom_lido_ml fica gravado como prova da leitura
      if (loja != null) {
        const { cupom_anuncio: _velho, leve: _leve, ...resto } = (o.promo_meta ?? {}) as Record<string, unknown>;
        void _velho; void _leve;
        const lido = { ...resto, cupom_lido_ml: { cupom: m.cupom, em: new Date().toISOString() } };
        await db.from("offers").update({ promo_meta: lido }).eq("id", o.id);
        o.promo_meta = (m.cupom ? { ...lido, cupom_anuncio: m.cupom.texto, cupom_a_mais: !m.cupom.incluso, cupom_preco_final: !!m.cupom.final } : lido) as OfertaPreco["promo_meta"];
      }
    }
  } catch (e) {
    loja = null;
    console.warn("[conferir-preco]", o.id, e instanceof Error ? e.message : e);
  }

  if (loja == null || !(loja > 0)) {
    const idade = Date.now() - Date.parse(o.created_at ?? "");
    if (plat === "ml" && !(idade < ML_FRESCO_MS)) {
      return { ok: false, loja: null, antes, motivo: "não consegui conferir o preço no ML e o preço guardado tem mais de 12h" };
    }
    return { ok: true, loja: null, antes, mudou: false, motivo: "sem leitura da loja agora; preço recente, segue" };
  }

  if (antes != null && antes > 0) {
    // 24/12: o preço do ML é o que a página mostra agora; o cupom do anúncio vai na legenda
    // preço idêntico (centavo a centavo) = confere; qualquer outra diferença vira o preço exato da loja
    if (Math.abs(loja - antes) < 0.01) {
      return { ok: true, loja, antes, mudou: false, motivo: "preço confere" };
    }
    if (plat === "ml" && precoLeveML(o, loja, comCupom)) {
      o.promo_meta = { ...(o.promo_meta ?? {}), leve: { cheio: loja } };
      return { ok: true, loja, antes, mudou: false, motivo: `preço com o cupom da tela (página R$ ${loja})` };
    }
    // 28/12 (Huggies M 172, post R$ 113,57 x página R$ 151,42 com 25% OFF na tela): o canal anuncia o preço já com o
    // cupom, então a comparação é com ele. O post sai com o preço da página e a legenda manda ativar o cupom.
    if ((comCupom ?? loja) > antes * TETO_SUBIDA) {
      return { ok: false, loja, antes, motivo: `preço subiu na loja (post R$ ${antes} x loja R$ ${loja})` };
    }
  }

  // corrige pro preço da loja (mais caro até 25%, ou mais barato)
  const orig = o.price_original != null && o.price_original > loja * 1.02 ? o.price_original : null;
  const desconto = orig ? Math.round((1 - loja / orig) * 100) : null;
  const patch: Record<string, unknown> = { price_current: loja, price_original: orig, discount_pct: desconto };
  // a frase da IA pode citar o preço antigo: descarta pra gerar de novo
  if (o.ai_caption && /R\$\s*\d/.test(o.ai_caption)) patch.ai_caption = null;
  await db.from("offers").update(patch).eq("id", o.id);
  o.price_current = loja;
  o.price_original = orig;
  o.discount_pct = desconto;
  if (patch.ai_caption === null) o.ai_caption = null;
  return { ok: true, loja, antes, mudou: true, motivo: `preço corrigido pro da loja (R$ ${antes} > R$ ${loja})` };
}
