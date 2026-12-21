// Pente fino a cada 2h do Ofertas Maternas (Bruno 16/12/2026: "pare de postar e avalie apenas os dados... verifique
// como estão sendo feitos os posts, quero que coordene as entregas... pente fino a cada 2h"). Só leitura.
//   node scripts/sync_anuncios.mjs 1 "120363345689119695@g.us" "As Ofertas Maternas#1"   (antes, pra ter o texto)
//   node scripts/garimpeira/pente.mjs [--horas 2]
// Confere os posts das últimas N horas no grupo #1 contra o jeito da equipe (commit 891e414): horário 8h-21h (rotina de 21/12: até as 20h), texto
// por loja, link certo de cada loja, produto (Amazon cara, repetido), barrados por motivo. Junto rodar checar.mjs.
import { todos } from "./_db.mjs";
const BRT = 108e5, agora = Date.now();
const hArg = process.argv.indexOf("--horas"), H = hArg > 0 ? +process.argv[hArg + 1] : 2;
const desde = new Date(agora - H * 36e5).toISOString(), loc = (t) => new Date(Date.parse(t) - BRT);
const GRUPO = "120363345689119695@g.us";
const A = [], pct = (a, b) => (b ? Math.round((100 * a) / b) + "%" : "-");
const loja = (u = "") => /amzn|amazon/.test(u) ? "amazon" : /meli\.la|mercadoli/.test(u) ? "ml" : /shopee/.test(u) ? "shopee"
  : /natura/.test(u) ? "natura" : /magazine|magalu|onelink/.test(u) ? "magalu" : u ? "outro" : "sem link";

const posts = (await todos(`anuncios?select=posted_at,url,product_raw,raw&group_id=eq.${GRUPO}&posted_at=gte.${desde}&order=posted_at`))
  .map((x) => ({ t: x.posted_at, url: x.url || "", prod: x.product_raw || "", txt: x.raw?.texto || "", l: loja(x.url || "") }));
console.log(`PENTE FINO ${loc(new Date(agora).toISOString()).toISOString().slice(0, 16).replace("T", " ")} · últimas ${H}h · grupo #1: ${posts.length} posts`);
const porLoja = posts.reduce((o, p) => ((o[p.l] = (o[p.l] ?? 0) + 1), o), {});
console.log("- lojas:", Object.entries(porLoja).map(([k, v]) => `${k} ${v} (${pct(v, posts.length)})`).join(" · ") || "nenhum post");

const probl = (p) => {
  const t = p.txt, r = [];
  const h = loc(p.t).getUTCHours() + loc(p.t).getUTCMinutes() / 60;
  if (h < 8 || h >= 21.2) r.push(`fora do horário (${loc(p.t).toISOString().slice(11, 16)})`);
  if (/Cupons? podem encerrar|CUPO(M|NS) .*🟡/i.test(t)) return r; // post de cupom tem formato próprio
  if (/🟠 AMAZON|🟡 MERCADO LIVRE|🔴 SHOPEE|🔵 MAGALU|🟤 NATURA/.test(t)) r.push("linha colorida da loja (modelo antigo)");
  if (/(pode acabar a qualquer momento|Garanta agora antes|pode não estar disponível|some rápido|tempo limitado)/i.test(t)) r.push("aviso no fim (modelo antigo)");
  if (/\*✅/.test(t)) r.push("✅ no nome (modelo antigo)");
  if (p.l === "amazon") {
    if (!/Link 🔗/.test(t)) r.push("Amazon sem 'Link 🔗'");
    if (!/tag=mrnofmaternas-20|amzn\.to|link\.amazon/.test(p.url)) r.push("link Amazon sem etiqueta conhecida");
    if (/\bfralda|len[cç]o/i.test(t) && !/programe e poupe/i.test(t)) r.push("fralda/lenço sem 'programe e poupe' (ok se vendido por terceiro)");
    const pr = +((t.match(/Por:?\s*R\$\s*([\d.]+,\d{2})/i) || [])[1] || "0").replace(/\./g, "").replace(",", ".");
    if (pr > 200 && !/fralda/i.test(t)) r.push(`Amazon acima de R$ 200 sem ser fralda (R$ ${pr})`);
  }
  if (p.l === "ml" && !/Link 🔗/.test(t)) r.push("ML sem 'Link 🔗'");
  if ((p.l === "shopee" || p.l === "magalu") && !/Compre aqui:/.test(t)) r.push(`${p.l} sem 'Compre aqui:'`);
  if (p.l === "magalu" && !/magazineluiza\.onelink\.me\//.test(p.url + t)) r.push("Magalu sem link do app (onelink)");
  if (p.l === "natura" && !/cupom/i.test(t)) r.push("Natura sem cupom");
  return r;
};
const ruins = posts.map((p) => ({ p, r: probl(p) })).filter((x) => x.r.length);
const contagem = {};
for (const x of ruins) for (const r of x.r) contagem[r] = (contagem[r] ?? 0) + 1;
console.log(`- formato: ${posts.length - ruins.length} de ${posts.length} no jeito da equipe`);
for (const [r, n] of Object.entries(contagem).sort((a, b) => b[1] - a[1])) {
  const ex = ruins.find((x) => x.r.includes(r));
  console.log(`    ${n}x ${r} · ex.: ${loc(ex.p.t).toISOString().slice(11, 16)} ${ex.p.prod.slice(0, 40)}`);
  if (!/ok se vendido/.test(r)) A.push(`${n} post(s): ${r}`);
}
// repetido nas últimas 24h
const dia = (await todos(`anuncios?select=posted_at,product_raw&group_id=eq.${GRUPO}&posted_at=gte.${new Date(agora - 864e5).toISOString()}&order=posted_at`));
const chave = (s) => (s || "").toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").slice(0, 40);
const vezes = {}; for (const x of dia) if (x.product_raw && !/^\W*cupo/i.test(x.product_raw)) vezes[chave(x.product_raw)] = (vezes[chave(x.product_raw)] ?? 0) + 1;
const rep = Object.entries(vezes).filter(([, v]) => v >= 3);
if (rep.length) { console.log("- repetidos 3x+ em 24h:", rep.map(([k, v]) => `${v}x ${k}`).join(" | ")); A.push(`${rep.length} produto(s) postados 3x ou mais em 24h`); }
// barrados nas últimas N horas, por motivo
const err = await todos(`publication_queue?select=error_message,offer:offers(platform)&status=eq.error&campaign_ids=cs.{c3fa658f-fb1d-4a65-a978-3576506e62a0}&created_at=gte.${desde}&order=id`);
const mot = {}; for (const e of err) { const k = `${e.offer?.platform}: ${(e.error_message || "").replace(/[\d.,]+/g, "#").slice(0, 60)}`; mot[k] = (mot[k] ?? 0) + 1; }
console.log(`- barrados na geral: ${err.length}`); for (const [k, v] of Object.entries(mot).sort((a, b) => b[1] - a[1]).slice(0, 6)) console.log(`    ${v}x ${k}`);
if (err.length >= 8) A.push(`${err.length} posts barrados na geral em ${H}h (vaga perdida)`);
console.log(A.length ? "\nALERTAS:\n" + A.map((x) => "! " + x).join("\n") : "\nPENTE OK");
