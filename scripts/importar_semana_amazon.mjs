// Importa a planilha "Ofertas da Semana" da Amazon (data/hora inicial, final, ASIN, categoria, título, capa, promoção)
// como OFERTA EXCLUSIVA, escolhida a dedo pela Garimpeira: a planilha é quase toda livro, roupa e importado.
// Uso: npx tsx scripts/importar_semana_amazon.mjs <arquivo.xlsx> <escolhas.json> [--dry]
//   escolhas.json = { "ofertas-maternas": ["pedaço do título (regex)", ...], "ofertas-lar": [...], "ofertas-mae": [...] }
//   Cada regex pega 1 oferta: a de maior desconto. Passa na regra do perfil e na lista de bloqueados.
import fs from "node:fs";
import * as XLSX from "xlsx";
import { createClient } from "@supabase/supabase-js";
import { foraDoPerfil } from "../src/lib/regras-perfil.ts";
import { carregarBloqueios, motivoBloqueio } from "../src/lib/bloqueados.ts";
const ler = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]));
const ENV = ler("D:/CLAUDE/.env.meta"), LOC = ler("D:/CLAUDE/ofertas-beta/.env.local");
const [ARQ, ESC] = process.argv.slice(2), DRY = process.argv.includes("--dry");
const PERFIL = { "ofertas-maternas": "8e8332fa-ebd8-41d5-948f-21bb6cd27a97", "ofertas-lar": "9b2a012e-4d44-41b3-8f1c-896c55c57d18", "ofertas-mae": "aa6b7dcb-11c6-4e8f-bcab-5965ec51462d" };
const quando = (s) => { const m = String(s).match(/(\d{4})\/(\d{2})\/(\d{2}) (\d{1,2}):(\d{2})/); return new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] + 3, +m[5])).toISOString(); };
const wb = XLSX.read(fs.readFileSync(ARQ));
const L = wb.SheetNames.flatMap((s) => XLSX.utils.sheet_to_json(wb.Sheets[s], { header: 1, raw: true })).filter((r) => /^[A-Z0-9]{10}$/.test(r[2] || ""))
  .map((r) => ({ inicio: quando(r[0]), fim: quando(r[1]), asin: r[2], cat: r[3], titulo: String(r[4]).trim(), capa: Number(r[5]), promo: Number(r[6]), desc: Math.round(Number(r[7]) * 100) }))
  .filter((o) => o.promo > 0 && o.capa > o.promo && Date.parse(o.fim) > Date.now());
const db = createClient(LOC.NEXT_PUBLIC_SUPABASE_URL, LOC.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const bloq = await carregarBloqueios(db), escolhas = JSON.parse(fs.readFileSync(ESC, "utf8")), sel = [], usados = new Set();
for (const [perfil, res] of Object.entries(escolhas)) for (const re of res) {
  const o = L.filter((x) => new RegExp(re, "i").test(x.titulo) && !usados.has(x.asin)).sort((a, b) => b.desc - a.desc)[0];
  if (!o) { console.log("não achei:", re); continue; }
  const m = foraDoPerfil(PERFIL[perfil], o.titulo) ?? motivoBloqueio(bloq, PERFIL[perfil], { title: o.titulo, platform: "amazon" });
  if (m) { console.log("barrada:", m, "|", o.titulo.slice(0, 60)); continue; }
  usados.add(o.asin); sel.push({ ...o, perfil });
}
const tok = await (await fetch("https://api.amazon.com/auth/o2/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "client_credentials", client_id: ENV.AMAZON_ACCESS_KEY, client_secret: ENV.AMAZON_SECRET_KEY, scope: "creatorsapi::default" }) })).json();
const info = {};
for (let i = 0; i < sel.length; i += 10) {
  const r = await fetch("https://creatorsapi.amazon/catalog/v1/getItems", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tok.access_token, "x-marketplace": "www.amazon.com.br" },
    body: JSON.stringify({ itemIds: sel.slice(i, i + 10).map((o) => o.asin), partnerTag: ENV.AMAZON_PARTNER_TAG || "manualdorec0c-20", marketplace: "www.amazon.com.br", resources: ["itemInfo.title", "images.primary.large", "offersV2.listings.availability", "offersV2.listings.price"] }) });
  for (const it of (await r.json().catch(() => ({})))?.itemsResult?.items ?? []) info[it.asin] = it;
  await new Promise((s) => setTimeout(s, 1100));
}
const curto = (t) => { let s = t.split(/\s[|–]\s/)[0].trim(); if (s.length > 110) s = s.slice(0, 110).replace(/[\s,;:-]+\S*$/, "") + "…"; return s; };
const nome = ARQ.split(/[\\/]/).pop().replace(/\.xlsx$/i, ""), R = {};
for (const o of sel) {
  const it = info[o.asin], img = it?.images?.primary?.large?.url, li = it?.offersV2?.listings?.[0], hoje = li?.price?.money?.amount ?? null;
  const c = (R[o.perfil] ??= { criadas: 0, repetidas: 0, recusadas: 0, erros: 0 });
  // preço de hoje já é igual ou menor que a "promoção": não é oferta de verdade
  const motivo = !img ? "sem foto" : !li || li.availability?.type === "OUT_OF_STOCK" ? "sem estoque" : hoje && hoje <= o.promo * 1.02 ? "já custa isso hoje (R$ " + hoje + ")" : null;
  console.log(motivo ? "FORA " + motivo : "ok  ", "|", o.perfil.slice(8), "|", o.desc + "% R$", o.promo, "de", o.capa, "(hoje " + hoje + ")", o.inicio.slice(5, 13), o.fim.slice(5, 10), "|", o.titulo.slice(0, 60));
  if (motivo) { c.recusadas++; continue; }
  if (DRY) { c.criadas++; continue; }
  const de = hoje && hoje > o.promo ? Math.min(o.capa, hoje) : o.capa;
  const r = await fetch("https://app.buscadorgeek.com.br/api/ingest", { method: "POST", headers: { "x-ingest-secret": ENV.CRON_SECRET_OFERTAS_BETA, "content-type": "application/json" }, body: JSON.stringify({
    source: "manual", source_ref: `exclusiva_amazon_${o.asin}_${o.inicio.slice(0, 10)}_${o.perfil}`, platform: "amazon", url: `https://www.amazon.com.br/dp/${o.asin}`, affiliate_url: `https://www.amazon.com.br/dp/${o.asin}?tag=manualdorec0c-20`,
    title: curto(it?.itemInfo?.title?.displayValue || o.titulo), price_current: o.promo, price_original: de, discount_pct: Math.round((1 - o.promo / de) * 100), image_url: img, perfil: o.perfil, kind: "produto", source_channel: "amazon exclusivas",
    promo_meta: { exclusiva: { inicio: o.inicio, fim: o.fim, preco_promo: o.promo, fonte: ("planilha amazon " + nome).slice(0, 80) }, categoria_amazon: o.cat } }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { c.erros++; console.log("   erro", r.status, JSON.stringify(j).slice(0, 150)); } else if (j.deduped) c.repetidas++; else if (j.skipped) { c.recusadas++; console.log("   recusada", j.skipped); } else c.criadas++;
}
console.log(DRY ? "(simulação)" : "", R);
