// Campeões da Shopee (21/12/2026, Bruno: "vamos começar pelos campeões"): produto que vendeu 3 vezes ou mais nos
// últimos 89 dias (API conversionReport, guardada em .saida/sh-api.json pelo vendas) vira oferta campeã no estoque das
// Maternas. A rotina do dia (src/lib/rotina.ts) tira campeão primeiro sempre que é hora de Shopee; o mesmo produto
// sai no máximo 1x por dia (CAMPEAO_INTERVALO_MS) e passa pela conferência de preço do envio.
// Uso: node scripts/garimpeira/campeoes-shopee.mjs [--gravar] [--min 3]
import fs from "fs"; import crypto from "crypto"; import { U, H, todos } from "./_db.mjs"; import { norm } from "./categorias.mjs";
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; }, tem = (k) => process.argv.includes(k);
const env = Object.fromEntries(fs.readFileSync("D:/CLAUDE/.env.meta", "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^['"](.*)['"]$/, "$1")]; }));
const PERFIL = "8e8332fa-ebd8-41d5-948f-21bb6cd27a97", MIN = +arg("--min", 3);
// fora do assunto do grupo (vendeu por carona na mesma loja, não pelo post)
const FORA = /natal|panettone|panetone|caneta|bermuda|masculin|album|numero residencial|tapete banheiro|toalhas? .*banh[aã]o|decora/;
const LEI = /mamadeira|chupeta|\bbico\b|formula infantil/;
const S = JSON.parse(fs.readFileSync(new URL("./.saida/sh-api.json", import.meta.url)));
const m = new Map();
for (const x of S) for (const o of x.orders || []) for (const i of o.items || []) {
  if (x.conversionStatus === "CANCELLED" || o.orderStatus === "CANCELLED") continue;
  const r = m.get(i.itemId) || { itemId: i.itemId, n: 0, nome: i.itemName, cat: i.globalCategoryLv1Name };
  r.n++; m.set(i.itemId, r);
}
const lista = [...m.values()].filter((r) => r.n >= MIN && !FORA.test(norm(r.nome)) && !LEI.test(norm(r.nome))).sort((a, b) => b.n - a.n);
console.log(`vendidos ${MIN}+ vezes, do assunto: ${lista.length}`);
const gql = async (q) => { const body = JSON.stringify({ query: q }), ts = Math.floor(Date.now() / 1000), sig = crypto.createHash("sha256").update(env.SHOPEE_APP_ID + ts + body + env.SHOPEE_APP_SECRET).digest("hex"); const j = await (await fetch("https://open-api.affiliate.shopee.com.br/graphql", { method: "POST", headers: { "content-type": "application/json", authorization: `SHA256 Credential=${env.SHOPEE_APP_ID},Timestamp=${ts},Signature=${sig}` }, body, signal: AbortSignal.timeout(15000) })).json(); if (j.errors) throw new Error(j.errors[0].message); return j.data; };
const ja = await todos(`offers?select=id,url,campeao,status&perfil_id=eq.${PERFIL}&platform=eq.shopee&campeao=eq.true`);
let novos = 0, marcados = 0, fora = 0;
for (const r of lista) {
  let n; try { n = (await gql(`{productOfferV2(itemId:${r.itemId},limit:1){nodes{itemId shopId productName priceMin priceDiscountRate imageUrl productLink offerLink ratingStar sales}}}`)).productOfferV2.nodes[0]; } catch (e) { console.log("  erro", r.itemId, e.message); continue; }
  if (!n) { console.log(`  fora do ar: ${r.nome.slice(0, 60)}`); fora++; continue; }
  const preco = Number(n.priceMin) || null, de = n.priceDiscountRate && preco ? +(preco / (1 - n.priceDiscountRate / 100)).toFixed(2) : null;
  const existe = ja.find((o) => String(o.url || "").includes(String(r.itemId)));
  console.log(`${r.n}x | R$ ${preco} | nota ${n.ratingStar} | ${existe ? "já é campeão" : "novo"} | ${n.productName.slice(0, 70)}`);
  if (!tem("--gravar") || existe) continue;
  const res = await fetch("https://app.buscadorgeek.com.br/api/ingest", { method: "POST", headers: { "content-type": "application/json", "x-ingest-secret": env.CRON_SECRET_OFERTAS_BETA },
    body: JSON.stringify({ source: "auto", source_ref: `campeao_shopee_${n.shopId}.${n.itemId}`, platform: "shopee", kind: "produto", url: n.productLink, affiliate_url: n.offerLink, title: n.productName, image_url: n.imageUrl, price_current: preco, price_original: de && de > preco ? de : null, perfil: "ofertas-maternas", source_channel: "campeoes shopee", promo_meta: { campeao_shopee: { vendas_89d: r.n, desde: "2026-12-21" } } }) });
  const j = await res.json().catch(() => ({}));
  const id = j.id || j.offer?.id || j.offer_id || (j.ids || [])[0];
  if (!res.ok || !id) { console.log("  ingest falhou", res.status, JSON.stringify(j).slice(0, 200)); continue; }
  novos++;
  const p = await fetch(`${U}offers?id=eq.${id}`, { method: "PATCH", headers: { ...H, "content-type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify({ campeao: true }) });
  if (p.ok) marcados++; else console.log("  marcar falhou", p.status);
  await new Promise((s) => setTimeout(s, 250));
}
console.log(`\n${tem("--gravar") ? "GRAVADO" : "SIMULAÇÃO"}: ${novos} ofertas novas, ${marcados} marcadas campeãs, ${fora} fora do ar`);
