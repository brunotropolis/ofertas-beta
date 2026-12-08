// Garimpeira × automático: teste lado a lado (Bruno, 07/12/2026: "testar ela junto com o que está saindo hoje...
// se ela for mais efetiva, migrar pra ela postar todos").
// Para cada post publicado nas campanhas das Maternas (geral, Enxoval, Fraldas) na janela, conta a venda DAQUELE produto:
//   - ML e Shopee: vendas com o mesmo nome (aproximado) nas 48h depois do post (venda tem data e hora).
//   - Amazon: a Amazon só dá venda por produto no MÊS; divide as unidades do mês pelos posts do produto no mês (aproximado).
// Lado "garimpeira" = oferta com promo_meta.garimpeira. Lado "automático" = item da fila com created_by vazio.
// Cuidados: venda de ML/Amazon é da conta inteira (bio, sites, Day entram junto), igual pros dois lados; ela escolhe
// produto que já vende (viés a favor dela), por isso o número que manda é venda POR POST e % de posts que venderam.
// Cliques (08/12/2026, junção com o Tio Patinhas): link_slugs liga o link curto à oferta e link_cliques conta o clique
// de gente (bot fora). Cada clique vai pro post mais recente daquela oferta nas 48h antes dele. Clique chega na hora,
// venda demora: clique alto e venda zero = problema de preço/loja; clique baixo = problema de escolha.
// Limite: Amazon sai com link direto desde 05/12 (sem clique contado) e nas Maternas só a metade lnks dos grupos conta
// clique. Vale igual pros dois lados, então serve pra comparar, não como total.
// Uso: node scripts/garimpeira/comparar.mjs [--desde 2026-12-08] [--ate AAAA-MM-DD]
import { todos } from "./_db.mjs";
import { norm } from "./categorias.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DESDE = arg("--desde", "2026-12-08");
const ATE = arg("--ate", new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10));
const CAMPS = { "c3fa658f-fb1d-4a65-a978-3576506e62a0": "geral", "5a6c841c-064d-403d-8fc4-cbc01b9cea2f": "enxoval", "e57e215a-ea44-4afb-a72d-573d9d7fc027": "fraldas" };
const STOP = new Set("de da do das dos para com sem e o a os as em por kit un unidades unidade und pacote pack bebe infantil baby premium".split(" "));
const tokens = (s) => new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
const parecido = (a, b) => { const A = tokens(a), B = tokens(b); if (!A.size || !B.size) return 0; let c = 0; for (const t of A) if (B.has(t)) c++; return c / Math.min(A.size, B.size); };
const R = (v) => "R$ " + Number(v || 0).toFixed(2).replace(".", ",");
const ini = new Date(`${DESDE}T00:00:00-03:00`).toISOString();
const fim = new Date(new Date(`${ATE}T00:00:00-03:00`).getTime() + 86400e3).toISOString();

const fila = await todos(`publication_queue?select=id,published_at,created_by,campaign_ids,offer:offers(id,title,platform,price_current,kind,promo_meta)&status=eq.published&published_at=gte.${ini}&published_at=lt.${fim}`);
const posts = fila.filter((q) => q.offer && q.offer.kind !== "cupom" && q.campaign_ids.some((c) => CAMPS[c]))
  .map((q) => ({ ...q, lado: q.offer.promo_meta?.garimpeira ? (q.offer.promo_meta.garimpeira.tipo === "novidade" ? "garimpeira (apostas)" : "garimpeira") : q.created_by ? "manual" : "automático" }))
  .filter((q) => q.lado !== "manual");
const fimVendas = new Date(new Date(fim).getTime() + 2 * 86400e3).toISOString();
const vendas = (await todos(`affiliate_sales?select=source,sold_at,product_name,units,commission,status&source=in.(ml,shopee)&sold_at=gte.${ini}&sold_at=lt.${fimVendas}`)).filter((v) => v.product_name && !/cancel/i.test(v.status || ""));
const amz = await todos(`affiliate_sales?select=product_name,units,commission,period_start&source=eq.amazon&period_start=gte.${DESDE.slice(0, 7)}-01`).then((x) => x.filter((v) => v.product_name && !/^(outros|none)/i.test(v.product_name)));

// Amazon: posts por produto no MÊS INTEIRO (qualquer lado), pra dividir a venda do mês por todos os posts daquele produto no mês
const iniMes = new Date(`${DESDE.slice(0, 7)}-01T00:00:00-03:00`).toISOString();
const filaMes = await todos(`publication_queue?select=published_at,offer:offers!inner(title,platform)&status=eq.published&offer.platform=eq.amazon&published_at=gte.${iniMes}`);
const amzPosts = {};
for (const p of filaMes) { const m = p.published_at.slice(0, 7); const k = m + "|" + [...tokens(p.offer.title)].slice(0, 6).join(" "); amzPosts[k] = (amzPosts[k] || 0) + 1; }

// cliques por post (oferta > slugs > cliques de gente)
const slugOffer = new Map((await todos(`link_slugs?select=slug,offer_id&offer_id=not.is.null`)).map((x) => [x.slug, x.offer_id]));
const cliques = await todos(`link_cliques?select=slug,clicked_at&bot=eq.false&clicked_at=gte.${ini}&clicked_at=lt.${fimVendas}`);
const postsPorOffer = {};
for (const p of posts) (postsPorOffer[p.offer.id] ??= []).push(p);
for (const arr of Object.values(postsPorOffer)) arr.sort((a, b) => (a.published_at < b.published_at ? 1 : -1));
for (const k of cliques) {
  const arr = postsPorOffer[slugOffer.get(k.slug)]; if (!arr) continue;
  const t = new Date(k.clicked_at).getTime();
  const p = arr.find((x) => { const pt = new Date(x.published_at).getTime(); return pt <= t && t < pt + 48 * 3600e3; });
  if (p) p.cliques = (p.cliques || 0) + 1;
}

const lados = {};
const semVenda = [];
for (const p of posts) {
  const loja = p.offer.platform || "?";
  let u = 0, c = 0;
  if (loja === "amazon") {
    const m = p.published_at.slice(0, 7); const k = m + "|" + [...tokens(p.offer.title)].slice(0, 6).join(" ");
    for (const v of amz) if (v.period_start.slice(0, 7) === m && parecido(p.offer.title, v.product_name) >= 0.7) { u += v.units || 0; c += Number(v.commission) || 0; }
    u /= amzPosts[k] || 1; c /= amzPosts[k] || 1;
  } else {
    const ate = new Date(new Date(p.published_at).getTime() + 48 * 3600e3).toISOString();
    for (const v of vendas) if (v.source === loja && v.sold_at >= p.published_at && v.sold_at < ate && parecido(p.offer.title, v.product_name) >= 0.7) { u += v.units || 1; c += Number(v.commission) || 0; }
  }
  const ck = p.cliques || 0;
  const L = (lados[p.lado] ??= { posts: 0, venderam: 0, u: 0, c: 0, ck: 0, lojas: {} });
  const S = (L.lojas[loja] ??= { posts: 0, venderam: 0, u: 0, c: 0, ck: 0 });
  for (const x of [L, S]) { x.posts++; if (u > 0) x.venderam++; x.u += u; x.c += c; x.ck += ck; }
  if (p.lado.startsWith("garimpeira") && u === 0 && ck >= 5) semVenda.push({ t: p.offer.title, loja, preco: p.offer.price_current, ck, dia: p.published_at.slice(5, 10) });
}

console.log(`TESTE LADO A LADO ${DESDE} a ${ATE} (posts publicados nas campanhas geral/enxoval/fraldas, sem cupom)`);
console.log(`(cliques: só a metade dos grupos com link lnks; Amazon sai com link direto e fica sem clique)`);
for (const [lado, L] of Object.entries(lados)) {
  console.log(`\n${lado.toUpperCase()}: ${L.posts} posts · ${Math.round((100 * L.venderam) / (L.posts || 1))}% venderam · ${(L.u / (L.posts || 1)).toFixed(2)} un/post · ${R(L.c / (L.posts || 1))} comissão/post · ${(L.ck / (L.posts || 1)).toFixed(1)} cliques/post · total ${R(L.c)}`);
  for (const [loja, S] of Object.entries(L.lojas).sort((a, b) => b[1].posts - a[1].posts)) console.log(`   ${loja.padEnd(7)} ${String(S.posts).padStart(4)} posts · ${Math.round((100 * S.venderam) / (S.posts || 1))}% venderam · ${(S.u / (S.posts || 1)).toFixed(2)} un/post · ${R(S.c / (S.posts || 1))}/post · ${(S.ck / (S.posts || 1)).toFixed(1)} cliques/post`);
}
if (semVenda.length) {
  console.log(`
CLICARAM E NÃO VENDERAM (dela, 5+ cliques, venda zero; Amazon só fecha no mês): olhar preço/loja`);
  for (const x of semVenda.sort((a, b) => b.ck - a.ck).slice(0, 8)) console.log(`   ${String(x.ck).padStart(3)} cliques · ${x.loja} · ${R(x.preco)} · ${x.dia} · ${(x.t || "").slice(0, 60)}`);
}
const g0 = lados["garimpeira"], g1 = lados["garimpeira (apostas)"];
const g = g0 || g1 ? { posts: (g0?.posts || 0) + (g1?.posts || 0), c: (g0?.c || 0) + (g1?.c || 0) } : null;
const a = lados["automático"];
if (g && a && g.posts >= 30) {
  const rg = g.c / g.posts, ra = a.c / a.posts;
  console.log(`\nVEREDITO PARCIAL: comissão por post ela ${R(rg)} × automático ${R(ra)} (${ra ? Math.round((100 * rg) / ra) : "-"}%).`);
} else console.log(`\nAinda pouco post dela pra comparar (precisa 30+; tem ${g?.posts || 0}). Amazon e ML/Shopee de hoje e ontem ainda incompletos.`);
