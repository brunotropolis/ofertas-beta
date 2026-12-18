// Check autônomo da Garimpeira (10/12, Bruno: "tu tá rodando um check autônomo seu?"). Só leitura.
//   node scripts/garimpeira/checar.mjs        → retrato do dia + lista ALERTAS
import fs from "fs"; import { todos } from "./_db.mjs";
const BRT = 108e5, agora = Date.now(), loc = t => new Date(t - BRT), iso = t => new Date(t).toISOString();
const dia = loc(agora).toISOString().slice(0, 10), h = loc(agora).getUTCHours() + loc(agora).getUTCMinutes() / 60;
const ini0 = Date.parse(dia + "T03:00:00Z"), fds = [0, 6].includes(loc(agora).getUTCDay());
const GERAL = "c3fa658f-fb1d-4a65-a978-3576506e62a0", MAT = "8e8332fa-ebd8-41d5-948f-21bb6cd27a97";
const PERFIS = [MAT, "9b2a012e-4d44-41b3-8f1c-896c55c57d18", "aa6b7dcb-11c6-4e8f-bcab-5965ec51462d"];
const COTA = { ml: .45, amazon: .33, shopee: .15 };
// Dia de plantão (src/lib/plantao.ts): janela e teto do plantão valem no lugar dos normais (12/12: alarme falso de teto 30 e de "fora do horário").
const PL = (() => { const m = fs.readFileSync(new URL("../../src/lib/plantao.ts", import.meta.url), "utf8").match(new RegExp('"' + dia + '":\\s*\\{([^}]*(?:\\{[^}]*\\}[^}]*)?)\\}')); if (!m) return null;
  const n = k => +(m[1].match(new RegExp(k + ":\\s*([\\d.]+)")) || [])[1], tetos = {}; for (const [, k, v] of (m[1].match(/tetos:\s*\{([^}]*)/)?.[1] || "").matchAll(/"([^"]+)":\s*(\d+)/g)) tetos[k] = +v;
  return { ini: n("ini"), fim: n("fim"), mult: n("mult") || 1, tetos }; })();
if (PL) console.log(`plantão hoje: ${PL.ini}h às ${PL.fim}h`);
const A = []; const media = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
console.log(`CHECK ${dia} ${loc(agora).toISOString().slice(11, 16)}`);

const camps = await todos(`campaigns?select=id,name,auto_daily_cap,auto_window_start,auto_window_end&is_active=eq.true&perfil_id=in.(${PERFIS})&order=id`);
const posts = await todos(`publication_queue?select=id,campaign_ids,published_at,scheduled_at,created_by,offer:offers(platform,title)&status=eq.published&published_at=gte.${iso(ini0 - 8 * 864e5)}&order=id`);
for (const c of camps) {
  const meus = posts.filter(p => p.campaign_ids?.includes(c.id)), t = p => Date.parse(p.published_at);
  const hoje = meus.filter(p => t(p) >= ini0).sort((a, b) => t(a) - t(b)), a = PL?.ini ?? c.auto_window_start ?? 8, f = PL?.fim ?? c.auto_window_end ?? 21;
  const teto = PL ? (PL.tetos[c.name] ?? Math.round(c.auto_daily_cap * PL.mult)) : c.id === GERAL && fds ? 30 : c.auto_daily_cap;
  // 18/12: "esperado" era o teto do dia proporcional à hora (80 na geral), que a geral nunca bate em dia útil (62 a 67) e
  // gerava alarme falso. Agora é a mediana dos últimos dias do mesmo tipo (útil ou fim de semana) até esta mesma hora.
  const hist = []; for (let d = 1; d <= 7; d++) { const i0 = ini0 - d * 864e5; if ([0, 6].includes(loc(i0 + 12 * 36e5).getUTCDay()) !== fds) continue; const n = meus.filter(p => t(p) >= i0 && t(p) < i0 + h * 36e5).length; if (n) hist.push(n); }
  hist.sort((x, y) => x - y);
  const esper = PL || !hist.length ? Math.round(teto * Math.min(1, Math.max(0, (h - a) / (f - a)))) : hist[Math.floor(hist.length / 2)];
  const dentro = h > a && h < f, parado = dentro ? (agora - Math.max(hoje.length ? t(hoje.at(-1)) : 0, ini0 + a * 36e5)) / 6e4 : 0;
  const tarde = meus.filter(p => t(p) >= ini0 - 864e5).filter(p => { const x = loc(t(p)).getUTCHours() + loc(t(p)).getUTCMinutes() / 60; return x >= f + .35 || x < a - .5; });
  console.log(`- ${c.name}: ${hoje.length} hoje (esperado ~${esper}, teto ${teto}), último há ${dentro ? Math.round(parado) + " min" : "-"}, fora do horário (24h+): ${tarde.length}`);
  if (/CANAL|CUPONS/.test(c.name)) continue; // ritmo depende do que aparece
  if (dentro && h > a + 2 && hoje.length < esper * .5) A.push(`${c.name}: só ${hoje.length} posts, esperado ~${esper}`);
  if (dentro && hoje.length >= teto && h < f - 2) A.push(`${c.name}: já gastou o teto (${teto}) e o grupo vai ficar mudo`);
  if (parado > Math.max(60, (f - a) * 60 / teto * 3)) A.push(`${c.name}: sem post há ${Math.round(parado)} min`);
  if (tarde.length) A.push(`${c.name}: ${tarde.length} posts fora do horário desde ontem (último ${loc(Math.max(...tarde.map(t))).toISOString().slice(5, 16)})`);
}
// mistura de lojas na geral
const g = posts.filter(p => p.campaign_ids?.includes(GERAL) && Date.parse(p.published_at) >= ini0), n = g.length;
const porLoja = g.reduce((o, p) => (o[p.offer?.platform] = (o[p.offer?.platform] ?? 0) + 1, o), {});
console.log("- lojas na geral:", JSON.stringify(porLoja));
if (n >= 12) for (const [l, m] of Object.entries(COTA)) if ((porLoja[l] ?? 0) < n * m * .5) A.push(`${l}: ${porLoja[l] ?? 0} de ${n} posts na geral, a cota era ~${Math.round(n * m)}`);
// coletores
for (const l of ["ml", "amazon", "shopee"]) {
  const hs = l === 'shopee' ? 30 : 12; // shopee traz pouco (3 a 12 por dia)
  const q = await todos(`offers?select=id&perfil_id=eq.${MAT}&platform=eq.${l}&source=eq.auto&created_at=gte.${iso(agora - hs * 36e5)}&order=id`);
  console.log(`- coletor ${l}: ${q.length} ofertas novas em ${hs}h`); if (!q.length && h > 9) A.push(`coletor ${l}: nenhuma oferta nova em ${hs}h`);
}
try { const l = fs.readFileSync(new URL("../../campanhas/lar-mae/ml/coletor.log", import.meta.url), "utf8").trim().split("\n").slice(-12); const ult = l.filter(x => /sem_link/.test(x)).slice(-3); if (ult.length && ult.every(x => /(\d+) produtos.*"sem_link":\1\b/.test(x))) A.push("login do Mercado Livre caiu no robô (nenhum link gerado): o Bruno precisa logar"); console.log("- coletor.log:", l.slice(-3).join(" | ").slice(0, 400)); } catch {}
// erros e atrasos
const err = await todos(`publication_queue?select=error_message,created_by,offer:offers(title)&status=eq.error&created_at=gte.${iso(ini0)}&order=id`);
console.log(`- erros na fila hoje: ${err.length}`); for (const e of err.slice(0, 5)) console.log(`    ${e.created_by ? "[MEU] " : ""}${(e.offer?.title || "").slice(0, 45)}: ${(e.error_message || "").slice(0, 90)}`);
if (err.filter(e => e.created_by).length) A.push(`${err.filter(e => e.created_by).length} escolha(s) minha(s) barrada(s) hoje`);
const atras = await todos(`publication_queue?select=id,scheduled_at&status=eq.pending&scheduled_at=lt.${iso(agora - 60 * 6e4)}&scheduled_at=gte.${iso(ini0)}&order=id`);
if (atras.length && h < 21) A.push(`${atras.length} post(s) agendado(s) mais de 1h atrasado(s)`);
// comissão: anteontem (dia fechado) contra a média dos 14 anteriores, por loja
const v = await todos(`affiliate_sales?select=external_id,source,sold_at,commission&sold_at=gte.${iso(ini0 - 17 * 864e5)}&order=sold_at,external_id`), som = {};
for (const x of v) { const d = loc(Date.parse(x.sold_at)).toISOString().slice(0, 10); (som[x.source] ??= {})[d] = (som[x.source][d] ?? 0) + Number(x.commission || 0); }
const d2 = loc(agora - 2 * 864e5).toISOString().slice(0, 10), ant = [...Array(14)].map((_, i) => loc(agora - (i + 3) * 864e5).toISOString().slice(0, 10));
for (const [s, o] of Object.entries(som)) { const m = media(ant.map(d => o[d] ?? 0)), x = o[d2] ?? 0; console.log(`- comissão ${s} ${d2}: R$ ${x.toFixed(0)} (média 14d R$ ${m.toFixed(0)})`); if (m > 30 && x < m * .5) A.push(`comissão ${s} em ${d2}: R$ ${x.toFixed(0)}, normal R$ ${m.toFixed(0)} (conferir se a leitura está em dia)`); }
console.log(A.length ? "\nALERTAS:\n" + A.map(x => "! " + x).join("\n") : "\nTUDO OK");
