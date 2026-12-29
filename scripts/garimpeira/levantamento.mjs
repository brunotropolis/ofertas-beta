// Levantamento único do Ofertas Maternas (Bruno, 18/12/2026: "tá foda toda hora tu mandar uma resposta diferente").
// TODO número de venda/comissão que a Garimpeira der sai daqui, com as definições abaixo. Não recalcular na mão.
//
// Uso: node scripts/garimpeira/levantamento.mjs [--corte 2026-12-17] [--dias]
//   --dias (Bruno, 23/12: "checar se estamos aumentando os valores diários"): só a tabela dia a dia da grade nova.
//     GRADE NOVA = 22/12 em diante. ANTES = 01 a 21/12, sem 16/12 (tem resto de
//     Black e o 12.12 dentro) e SEMANA ANTERIOR = 15 a 21/12, sem 16/12 (base principal). Também contra o mesmo dia de 2025 e a média da equipe.
//     Dia "aberto" = ontem ou hoje (a venda ainda entra): aparece, mas fica fora da média. Cada rodada guarda a foto do
//     dia em .saida/valores-dia.json, pra comparar dias com a mesma idade de leitura.
//   --semana [--corte domingo]: relatório de segunda. Semana = 7 dias até o corte (segunda a domingo), conta inteira, por loja.
//     Bases por semana: 8 SEMANAS anteriores (Natura só desde 23/11, primeira semana inteira de leitura), MESMAS DATAS de 2025,
//     EQUIPE = jan a set/2026 (média por dia x 7). R$ por post = comissão da conta inteira / posts no grupo #1 (tabela anuncios;
//     rodar sync_anuncios.mjs 14 antes). Por post: 6 semanas anteriores (antes de 09/11 o link curto esconde a loja) e equipe em ago e set.
//   grava scripts/garimpeira/.saida/levantamento.json e imprime as tabelas.
//
// DEFINIÇÕES (não mudar sem registrar no 🧭 do diário):
// - Faturamento = comissão (o que a gente ganha), vendas canceladas fora, pendentes dentro.
// - Dia = dia BRT. Corte = último dia com as 5 leituras fechadas (padrão: ontem). Mês corrente = do dia 1 ao corte.
// - Conta inteira = tudo que a loja paga pra conta (grupos + bio + sites + Day). A planilha da equipe é conta inteira
//   (ML da planilha bate com o affiliate_sales mês a mês).
// - Amazon: a linha `manualdorec0c-20` do afiliado_etiquetas_diario JÁ É O TOTAL da loja (inclui as mrnof*-20; em 55
//   dias a soma das mrnof nunca passou o total em itens nem cliques). Nunca somar 0c-20 + mrnof (erro de 17-18/12).
//   Grupos = mrnof*-20. Bio/sites/Day = 0c-20 menos mrnof.
// - ML: etiquetas são separadas e somam o total. Grupos = asofertasmaternas + mrnoflnks + mrnof* ; Day = manualmanual...
// - Ticket médio = valor vendido / itens vendidos (preço médio do item). Amazon: só produtos visíveis (o "Outros" não tem valor).
// - Fonte por loja e mês: affiliate_sales quando cobre o mês inteiro; antes disso a planilha da equipe (só comissão).
// - Bases: EQUIPE = média/dia de mar a ago/2026 · 2025 = mesmo mês de 2025 · RECENTE = 4 semanas fechadas antes do corte.
import fs from "fs";
import { todos } from "./_db.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const ontem = new Date(Date.now() - 3 * 36e5 - 864e5).toISOString().slice(0, 10);
const CORTE = arg("--corte", ontem);
const LOJAS = ["ml", "amazon", "shopee", "natura", "magalu"];
// primeiro mês inteiro no affiliate_sales (antes = planilha)
const DESDE = { ml: "2026-04", amazon: "2026-03", shopee: "2026-08", magalu: "2026-10", natura: "2026-11" };
// meses sem dado completo de nenhuma fonte
const PARCIAL = { "natura|2026-10": "planilha só até 18/10", "natura|2026-11": "leitura só desde 19/11" };
const brt = (s) => new Date(new Date(s).getTime() - 3 * 36e5).toISOString().slice(0, 10);
const diasNoMes = (m) => { const [y, mm] = m.split("-").map(Number); const fim = new Date(Date.UTC(y, mm, 0)).getUTCDate();
  return m === CORTE.slice(0, 7) ? +CORTE.slice(8, 10) : fim; };
const meses = []; for (let d = new Date(Date.UTC(2025, 0, 1)); d.toISOString().slice(0, 7) <= CORTE.slice(0, 7); d.setUTCMonth(d.getUTCMonth() + 1)) meses.push(d.toISOString().slice(0, 7));

// ── coleta ──
const plan = await todos("ofertas_historico_comissao?select=dia,loja,comissao");
const sales = await todos(`affiliate_sales?source=in.(ml,shopee,natura,magalu)&status=neq.CANCELLED&sold_at=lte.${CORTE}T23:59:59-03:00&select=source,sold_at,gross_value,units,commission`);
const amzM = await todos("affiliate_sales?source=eq.amazon&select=period_start,period_end,store,gross_value,units,commission,product_name");
const etq = await todos(`afiliado_etiquetas_diario?dia=lte.${CORTE}&select=fonte,tag,dia,cliques,vendas,comissao`);

const M = {}; // loja|mes -> {com, itens, valor, itensValor, fonte}
const cel = (l, m) => (M[l + "|" + m] ??= { com: 0, itens: null, valor: null, itensValor: null, fonte: null });
for (const r of plan) { const m = r.dia.slice(0, 7); if (DESDE[r.loja] && m >= DESDE[r.loja]) continue; if (!LOJAS.includes(r.loja) || r.dia > CORTE) continue;
  const c = cel(r.loja, m); c.com += +r.comissao || 0; c.fonte = "planilha da equipe"; }
for (const r of sales) { const d = brt(r.sold_at), m = d.slice(0, 7); if (m < DESDE[r.source]) continue;
  const c = cel(r.source, m); c.fonte = "leitura da loja"; c.com += +r.commission || 0; c.itens = (c.itens || 0) + (+r.units || 1);
  c.valor = (c.valor || 0) + (+r.gross_value || 0); c.itensValor = (c.itensValor || 0) + (+r.units || 1); }
// Amazon: comissão do mês = soma do total diário 0c-20 quando existe; senão o balde mensal (0c-20 + 04-20)
const amzDia = {}; for (const r of etq) if (r.fonte === "amazon" && r.tag === "manualdorec0c-20") amzDia[r.dia] = r;
for (const m of meses) { if (m < DESDE.amazon) continue; const c = cel("amazon", m); c.fonte = "leitura da loja";
  const b = amzM.filter((r) => r.period_start.slice(0, 7) === m);
  const dias = Object.values(amzDia).filter((r) => r.dia.slice(0, 7) === m);
  c.com = b.reduce((a, r) => a + (+r.commission || 0), 0);
  c.itens = b.reduce((a, r) => a + (+r.units || 0), 0);
  const vis = b.filter((r) => !/^Outros/.test(r.product_name || "") && +r.units > 0);
  c.valor = vis.reduce((a, r) => a + (+r.gross_value || 0), 0); c.itensValor = vis.reduce((a, r) => a + (+r.units || 0), 0);
  if (m === CORTE.slice(0, 7) && dias.length) { c.com = dias.reduce((a, r) => a + (+r.comissao || 0), 0); c.itens = dias.reduce((a, r) => a + (+r.vendas || 0), 0); } }

const linha = (l, m) => { const c = M[l + "|" + m]; const dd = diasNoMes(m); if (!c) return { loja: l, mes: m, dias: dd, com: null };
  return { loja: l, mes: m, dias: dd, fonte: c.fonte, parcial: PARCIAL[l + "|" + m] || null, com: +c.com.toFixed(2), comDia: +(c.com / dd).toFixed(1),
    itens: c.itens, itensDia: c.itens != null ? +(c.itens / dd).toFixed(1) : null,
    ticket: c.itensValor ? +(c.valor / c.itensValor).toFixed(0) : null, comPorItem: c.itens ? +(c.com / c.itens).toFixed(2) : null }; };
const tabela = meses.flatMap((m) => LOJAS.map((l) => linha(l, m)));

// ── bases ──
const media = (l, ms) => { const ls = ms.map((m) => linha(l, m)).filter((x) => x.com != null && !x.parcial); const d = ls.reduce((a, x) => a + x.dias, 0);
  return d ? +(ls.reduce((a, x) => a + x.com, 0) / d).toFixed(1) : null; };
const EQUIPE = ["2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08"];
const mesAtual = CORTE.slice(0, 7), mes2025 = "2025" + mesAtual.slice(4);
// recente: 28 dias até o corte, por dia (ML/Shopee/Natura/Magalu pelas vendas; Amazon pelo total diário)
const ini28 = new Date(new Date(CORTE + "T12:00:00Z").getTime() - 27 * 864e5).toISOString().slice(0, 10);
const porDia = {}; const pd = (l, d) => ((porDia[l] ??= {})[d] ??= 0);
for (const r of sales) { const d = brt(r.sold_at); if (d < ini28) continue; pd(r.source, d); porDia[r.source][d] += +r.commission || 0; }
for (const [d, r] of Object.entries(amzDia)) if (d >= ini28) { pd("amazon", d); porDia.amazon[d] += +r.comissao || 0; }
const bases = LOJAS.map((l) => ({ loja: l, equipe: media(l, EQUIPE), ano2025: media(l, [mes2025]), recente28: +(Object.values(porDia[l] || {}).reduce((a, v) => a + v, 0) / 28).toFixed(1),
  mesAtual: linha(l, mesAtual).comDia ?? null }));

// ── grupos × resto da conta (mês corrente) ──
const ini = mesAtual + "-01"; const ds = etq.filter((r) => r.dia >= ini);
const soma = (f) => +ds.filter(f).reduce((a, r) => a + (+r.comissao || 0), 0).toFixed(2);
const amzTot = soma((r) => r.fonte === "amazon" && r.tag === "manualdorec0c-20"), amzGr = soma((r) => r.fonte === "amazon" && /^mrnof/.test(r.tag));
const mlGr = soma((r) => r.fonte === "ml" && (/^mrnof/.test(r.tag) || r.tag === "asofertasmaternas")), mlDay = soma((r) => r.fonte === "ml" && /^manualmanual/.test(r.tag));
const nd = +CORTE.slice(8, 10);
const grupos = { periodo: `${ini} a ${CORTE}`, dias: nd,
  amazon: { total: amzTot, grupos: amzGr, resto: +(amzTot - amzGr).toFixed(2) },
  ml: { grupos: mlGr, day: mlDay, outras: +(soma((r) => r.fonte === "ml") - mlGr - mlDay).toFixed(2) } };

// ── mudança de regra: antes × depois, SÓ etiquetas dos grupos (ML + Amazon), por dia ──
// ANTES = 01 a 15/12 · DEPOIS = 17/12 até o corte (16/12 é o dia da mudança, fica fora). Corte máximo: anteontem (ontem é parcial).
// Cupom do ML postado no grupo sai com a etiqueta manualmanual (20/12), então a venda de cupom fica de fora dos grupos.
const anteontem = new Date(Date.now() - 3 * 36e5 - 2 * 864e5).toISOString().slice(0, 10);
const FIM = CORTE < anteontem ? CORTE : anteontem;
const ehGrupo = (r) => /^mrnof/.test(r.tag) || r.tag === "asofertasmaternas";
const grDia = {}; for (const r of etq) if (r.dia >= "2026-12-01" && r.dia <= FIM && ["ml", "amazon"].includes(r.fonte) && ehGrupo(r)) ((grDia[r.dia] ??= { ml: 0, amazon: 0 })[r.fonte] += +r.comissao || 0);
const med = (ds, l) => ds.length ? +(ds.reduce((a, d) => a + grDia[d][l], 0) / ds.length).toFixed(0) : null;
const dA = Object.keys(grDia).filter((d) => d <= "2026-12-15"), dD = Object.keys(grDia).filter((d) => d >= "2026-12-17").sort();
const antesDepois = { antes: { ml: med(dA, "ml"), amazon: med(dA, "amazon"), dias: dA.length }, depois: dD.map((d) => ({ dia: d, ml: Math.round(grDia[d].ml), amazon: Math.round(grDia[d].amazon) })) };

// ── dia a dia da grade nova (--dias) ──
if (process.argv.includes("--dias")) {
  const GRADE = "2026-12-22", hoje = brt(new Date().toISOString());
  const dias = []; for (let d = new Date("2026-12-01T12:00:00Z"); d.toISOString().slice(0, 10) <= CORTE; d.setUTCDate(d.getUTCDate() + 1)) dias.push(d.toISOString().slice(0, 10));
  const p25 = {}; for (const r of plan) if (LOJAS.includes(r.loja)) p25[r.dia] = (p25[r.dia] || 0) + (+r.comissao || 0);
  const L = dias.map((d) => { const x = { dia: d }; for (const l of LOJAS) x[l] = +(l === "amazon" ? +(amzDia[d]?.comissao || 0) : (porDiaTudo(l, d))).toFixed(2);
    x.total = +LOJAS.reduce((a, l) => a + x[l], 0).toFixed(2);
    const g = etq.filter((r) => r.dia === d && ["ml", "amazon"].includes(r.fonte) && (/^mrnof/.test(r.tag) || r.tag === "asofertasmaternas"));
    x.grupos = +g.reduce((a, r) => a + (+r.comissao || 0), 0).toFixed(2); x.itens = sales.filter((r) => brt(r.sold_at) === d).reduce((a, r) => a + (+r.units || 1), 0) + (+(amzDia[d]?.vendas || 0));
    x.ano2025 = p25["2025" + d.slice(4)] ?? null; x.semAmazon = !amzDia[d]; x.aberto = d >= anteontemMais1(hoje); return x; });
  function anteontemMais1(h) { return new Date(new Date(h + "T12:00:00Z").getTime() - 864e5).toISOString().slice(0, 10); }
  function porDiaTudo(l, d) { return sales.filter((r) => r.source === l && brt(r.sold_at) === d).reduce((a, r) => a + (+r.commission || 0), 0); }
  const m = (ls, k) => { const v = ls.map((x) => x[k]).filter((x) => x != null); return v.length ? Math.round(v.reduce((a, x) => a + x, 0) / v.length) : null; };
  const antes = L.filter((x) => x.dia < GRADE && x.dia !== "2026-12-16"), semana = antes.filter((x) => x.dia >= "2026-12-15"), nova = L.filter((x) => x.dia >= GRADE), fechados = nova.filter((x) => !x.aberto && !x.semAmazon);
  const sem = (d) => ["dom", "seg", "ter", "qua", "qui", "sex", "sab"][new Date(d + "T12:00:00Z").getUTCDay()];
  const eq = Math.round(LOJAS.reduce((a, l) => a + (media(l, EQUIPE) || 0), 0));
  console.log(`VALOR POR DIA · comissão em R$ · leitura ${new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 16).replace("T", " ")}`);
  console.log("dia         ML   Amazon Shopee Natura Magalu | TOTAL | só grupos | itens | mesmo dia 2025");
  for (const x of L.filter((x) => x.dia >= "2026-12-14")) console.log(`${x.dia.slice(8)}/${x.dia.slice(5, 7)} ${sem(x.dia)}`, ...LOJAS.map((l) => String(Math.round(x[l])).padStart(6)), "|", String(Math.round(x.total)).padStart(5), "|", String(Math.round(x.grupos)).padStart(9), "|", String(x.itens).padStart(5), "|", String(x.ano2025 == null ? "-" : Math.round(x.ano2025)).padStart(6), x.dia >= GRADE ? "GRADE NOVA" : "", x.semAmazon ? "SEM LEITURA DA AMAZON" : x.aberto ? "(aberto, ainda sobe)" : "");
  const v = (ls) => `total ${m(ls, "total")} · grupos ${m(ls, "grupos")} · itens ${m(ls, "itens")}`;
  console.log(`\nMÉDIA POR DIA\nantes (01 a 21/12, sem 16/12, ${antes.length} dias): ${v(antes)}\nsemana anterior (15 a 21/12, sem 16/12, ${semana.length} dias, sem Black nem 12.12): ${v(semana)}\ngrade nova, dias fechados (${fechados.length}): ${fechados.length ? v(fechados) + ` · mesmos dias de 2025 ${m(fechados, "ano2025")}` : "nenhum ainda"}\nequipe (mar a ago/26): total ${eq}`);
  // 23/12 (Bruno: "coloca também a média de dezembro de 2025 na conta por causa do período entre natal e ano novo"): conta inteira
  const m25 = (i, f) => { const v = Object.entries(p25).filter(([d]) => d >= `2025-12-${i}` && d <= `2025-12-${f}`).map(([, x]) => x), n = +f - +i + 1; return `${Math.round(v.reduce((a, x) => a + x, 0) / n)}${v.length < n ? ` (${n - v.length} dias sem dado contam zero)` : ""}`; };
  console.log(`DEZEMBRO DE 2025 (só total): mês inteiro ${m25("01", "31")} · 01 a 21 ${m25("01", "21")} · 22 a 31 ${m25("22", "31")} · entre Natal e Ano Novo (26 a 31) ${m25("26", "31")}`);
  const pct = (x, y) => (y ? Math.round((x / y) * 100) + "%" : "-");
  const ate = fechados.length ? fechados : null;
  console.log(`DE CADA R$ 100 DE 2025, QUANTO FAZEMOS: antes (01 a 21/12) ${pct(m(antes, "total"), m(antes, "ano2025"))} · semana anterior ${pct(m(semana, "total"), m(semana, "ano2025"))} · grade nova ${ate ? pct(m(ate, "total"), m(ate, "ano2025")) + ` (${ate.length} dias fechados)` : "nenhum dia fechado"}. Mesmos dias dos dois anos: subiu = melhorou mesmo com o Natal.`);
  const arq = new URL("./.saida/valores-dia.json", import.meta.url); fs.mkdirSync(new URL("./.saida/", import.meta.url), { recursive: true });
  let fotos = {}; try { fotos = JSON.parse(fs.readFileSync(arq, "utf8")); } catch { /* 1ª vez */ }
  fotos[hoje] = L.filter((x) => x.dia >= "2026-12-14").map(({ dia, total, grupos, itens }) => ({ dia, total, grupos, itens }));
  fs.writeFileSync(arq, JSON.stringify(fotos, null, 1));
  const idade1 = Object.entries(fotos).map(([h, ls]) => { const o = anteontemMais1(h), x = ls.find((y) => y.dia === o); return x ? `${o.slice(8)}/12: ${Math.round(x.total)}` : null; }).filter(Boolean);
  console.log("Foto do dia seguinte (todos com 1 dia de leitura, dá pra comparar entre si): " + idade1.join(" · "));
  process.exit(0);
}

// ── semana fechada (--semana) ──
if (process.argv.includes("--semana")) {
  const mais = (d, n) => new Date(new Date(d + "T12:00:00Z").getTime() + n * 864e5).toISOString().slice(0, 10);
  const G1 = "120363345689119695@g.us";
  const lojaUrl = (u = "") => /amzn|amazon/.test(u) ? "amazon" : /meli\.la|mercadoli|melii\./.test(u) ? "ml" : /shopee|shope\./.test(u) ? "shopee" : /natura|natur\./.test(u) ? "natura" : /magazine|magalu|onelink|magal\./.test(u) ? "magalu" : "outro";
  const posts = (await todos(`anuncios?select=posted_at,url&group_id=eq.${G1}&order=posted_at,url`)).map((x) => ({ d: brt(x.posted_at), l: lojaUrl(x.url || "") }));
  const com = (l, i, f) => l === "amazon" ? Object.values(amzDia).filter((r) => r.dia >= i && r.dia <= f).reduce((a, r) => a + (+r.comissao || 0), 0)
    : sales.filter((r) => r.source === l && brt(r.sold_at) >= i && brt(r.sold_at) <= f).reduce((a, r) => a + (+r.commission || 0), 0);
  const itens = (l, i, f) => l === "amazon" ? Object.values(amzDia).filter((r) => r.dia >= i && r.dia <= f).reduce((a, r) => a + (+r.vendas || 0), 0)
    : sales.filter((r) => r.source === l && brt(r.sold_at) >= i && brt(r.sold_at) <= f).reduce((a, r) => a + (+r.units || 1), 0);
  const cliq = (l, i, f) => l === "amazon" ? Object.values(amzDia).filter((r) => r.dia >= i && r.dia <= f).reduce((a, r) => a + (+r.cliques || 0), 0)
    : l === "ml" ? etq.filter((r) => r.fonte === "ml" && r.dia >= i && r.dia <= f).reduce((a, r) => a + (+r.cliques || 0), 0) : null;
  const np = (l, i, f) => posts.filter((p) => p.l === l && p.d >= i && p.d <= f).length;
  const grupo = (l, i, f) => etq.filter((r) => r.fonte === l && r.dia >= i && r.dia <= f && ehGrupo(r)).reduce((a, r) => a + (+r.comissao || 0), 0);
  const ini = mais(CORTE, -6), sems = Array.from({ length: 8 }, (_, k) => [mais(ini, -7 * (k + 1)), mais(ini, -7 * k - 1)]);
  const md = (v) => v.length ? v.reduce((a, x) => a + x, 0) / v.length : null, n0 = (v) => v == null ? "-" : v.toFixed(0), n2 = (v) => v == null || !isFinite(v) ? "-" : v.toFixed(2);
  const JS = ["01", "02", "03", "04", "05", "06", "07", "08", "09"].map((m) => "2026-" + m);
  console.log(`SEMANA ${ini} a ${CORTE} · conta inteira · grupo #1: ${posts.filter((p) => p.d >= ini && p.d <= CORTE).length} posts`);
  console.log("loja    posts cliques itens comissao | 8sem  %  | 2025  % | equipe % || R$/post | 6sem | equipe ago-set");
  const T = { c: 0, b: 0, a: 0, e: 0 }; const pc = (x, y) => y ? Math.round(100 * x / y) + "%" : "-";
  for (const l of LOJAS) {
    const c = com(l, ini, CORTE), b8 = md(sems.filter(([i]) => l !== "natura" || i >= "2026-11-23").map(([i, f]) => com(l, i, f)));
    const a = plan.filter((r) => r.loja === l && r.dia >= "2025" + ini.slice(4) && r.dia <= "2025" + CORTE.slice(4)).reduce((x, r) => x + (+r.comissao || 0), 0);
    const e = media(l, JS) * 7, p = np(l, ini, CORTE), s6 = sems.filter(([i]) => i >= "2026-11-09" && (l !== "natura" || i >= "2026-11-23"));
    const pp = s6.reduce((x, [i, f]) => x + com(l, i, f), 0) / s6.reduce((x, [i, f]) => x + np(l, i, f), 0);
    const dAS = posts.filter((x) => x.l === l && x.d >= "2026-08-01" && x.d <= "2026-09-30").length, cAS = (linha(l, "2026-08").com || 0) * 28 / 31 + (linha(l, "2026-09").com || 0); // anuncios começa em 04/08
    T.c += c; T.b += b8; T.a += a; T.e += e;
    console.log(l.padEnd(8), p, cliq(l, ini, CORTE) ?? "-", itens(l, ini, CORTE), n2(c), "|", n0(b8), pc(c, b8), "|", n0(a), pc(c, a), "|", n0(e), pc(c, e), "||", n2(c / p), "|", n2(pp), "|", n2(cAS / dAS));
  }
  console.log("TOTAL", n2(T.c), "|", n0(T.b), pc(T.c, T.b), "|", n0(T.a), pc(T.c, T.a), "|", n0(T.e), pc(T.c, T.e));
  console.log("primeiro post guardado em anuncios:", posts[0]?.d);
  console.log("\nSEMANA A SEMANA (comissão ML/Amazon/Shopee/Natura/Magalu · posts · cliques ML/Amazon · só grupos ML+Amazon)");
  for (const [i, f] of [[ini, CORTE], ...sems]) console.log(i, LOJAS.map((l) => n0(com(l, i, f))).join("/"), "=", n0(LOJAS.reduce((x, l) => x + com(l, i, f), 0)), "·", LOJAS.map((l) => np(l, i, f)).join("/"), "outro", np("outro", i, f), "·", cliq("ml", i, f) + "/" + cliq("amazon", i, f), "· grupos", n0(grupo("ml", i, f)) + "+" + n0(grupo("amazon", i, f)));
  const conv = (i, f) => { const r = etq.filter((x) => x.fonte === "amazon" && x.tag === "mrnofmaternas-20" && x.dia >= i && x.dia <= f); const c = r.reduce((a, x) => a + (+x.cliques || 0), 0), v = r.reduce((a, x) => a + (+x.vendas || 0), 0); return `${v}/${c} = ${(100 * v / c).toFixed(1)}%`; };
  console.log("conversão Amazon grupos: semana", conv(ini, CORTE), "· 01 a 15/12", conv("2026-12-01", "2026-12-15"));
  for (const [n, i, f] of [["01 a 15/12", "2026-12-01", "2026-12-15"], ["17 a 21/12", "2026-12-17", "2026-12-21"], ["22/12 ao corte", "2026-12-22", CORTE], ["17/12 ao corte", "2026-12-17", CORTE]]) {
    const nd = Math.round((new Date(f) - new Date(i)) / 864e5) + 1, a25 = plan.filter((r) => LOJAS.includes(r.loja) && r.dia >= "2025" + i.slice(4) && r.dia <= "2025" + f.slice(4)).reduce((x, r) => x + (+r.comissao || 0), 0), c = LOJAS.reduce((x, l) => x + com(l, i, f), 0);
    console.log(`mudança 16/12 · ${n}: grupos ML ${n0(grupo("ml", i, f) / nd)} + Amazon ${n0(grupo("amazon", i, f) / nd)} por dia · conta ${n0(c / nd)}/dia · 2025 ${n0(a25 / nd)}/dia · ${pc(c, a25)}`);
  }
  process.exit(0);
}

const out = { gerado: new Date().toISOString(), corte: CORTE, definicoes: "ver cabeçalho do levantamento.mjs", tabela, bases, grupos, antesDepois };
fs.mkdirSync(new URL("./.saida/", import.meta.url), { recursive: true });
fs.writeFileSync(new URL("./.saida/levantamento.json", import.meta.url), JSON.stringify(out, null, 1));

// ── impressão ──
const f = (v) => (v == null ? "-" : String(v));
console.log(`LEVANTAMENTO ÚNICO · corte ${CORTE}\n`);
console.log("BASES (comissão por dia, conta inteira)\nloja     equipe(mar-ago/26)  mesmo mês 2025  últimos 28d  mês atual");
for (const b of bases) console.log(b.loja.padEnd(8), f(b.equipe).padStart(10), f(b.ano2025).padStart(15), f(b.recente28).padStart(12), f(b.mesAtual).padStart(10));
const tot = (k) => +bases.reduce((a, b) => a + (b[k] || 0), 0).toFixed(1);
console.log("TOTAL   ", f(tot("equipe")).padStart(10), f(tot("ano2025")).padStart(15), f(tot("recente28")).padStart(12), f(tot("mesAtual")).padStart(10));
console.log(`\nGRUPOS x RESTO (${grupos.periodo}, por dia): Amazon total ${(amzTot / nd).toFixed(0)} = grupos ${(amzGr / nd).toFixed(0)} + bio/sites ${((amzTot - amzGr) / nd).toFixed(0)} · ML grupos ${(mlGr / nd).toFixed(0)} + Day ${(mlDay / nd).toFixed(0)} + outras ${(grupos.ml.outras / nd).toFixed(0)}`);
console.log("\nMUDANÇA DE 16/12, só grupos (ML+Amazon): antes " + (antesDepois.antes.ml + antesDepois.antes.amazon) + "/dia (ML " + antesDepois.antes.ml + ", Amazon " + antesDepois.antes.amazon + ", " + antesDepois.antes.dias + " dias) · " + antesDepois.depois.map((x) => `${x.dia}: ${x.ml + x.amazon} (ML ${x.ml}, Amazon ${x.amazon})`).join(" · "));
console.log("\nMÊS A MÊS (2026)  com/dia | itens/dia | ticket | com/item");
for (const m of meses.filter((m) => m >= "2026-01")) console.log(m, LOJAS.map((l) => { const x = linha(l, m); return `${l} ${f(x.comDia)}|${f(x.itensDia)}|${f(x.ticket)}|${f(x.comPorItem)}${x.parcial ? "*" : ""}`; }).join("  "));
