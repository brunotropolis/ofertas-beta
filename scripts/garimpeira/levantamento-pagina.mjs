// Gera a página do levantamento único a partir de .saida/levantamento.json (rodar levantamento.mjs antes).
// Uso: node scripts/garimpeira/levantamento-pagina.mjs  > grava .saida/levantamento.html (publicar no artifact
// "Faturamento Ofertas Maternas", slug dcbccc0e-4726-4f0f-9b01-f88523850932).
import fs from "fs";
const L = JSON.parse(fs.readFileSync(new URL("./.saida/levantamento.json", import.meta.url)));
const NOME = { ml: "Mercado Livre", amazon: "Amazon", shopee: "Shopee", natura: "Natura", magalu: "Magalu" };
const r$ = (v) => (v == null ? "–" : "R$ " + Math.round(v).toLocaleString("pt-BR"));
const n1 = (v) => (v == null ? "–" : String(v).replace(".", ","));
const dataBR = (d) => d.slice(8, 10) + "/" + d.slice(5, 7);
const B = L.bases, T = (k) => B.reduce((a, b) => a + (b[k] || 0), 0);
const eq = T("equipe"), a25 = T("ano2025"), r28 = T("recente28"), atual = T("mesAtual");
const pct = Math.round((100 * atual) / eq);
const max = Math.max(...B.map((b) => Math.max(b.equipe || 0, b.mesAtual || 0)));
const barras = B.map((b) => `<div class=loja><div class=ln><b>${NOME[b.loja]}</b><span>${r$(b.mesAtual)} agora · ${r$(b.equipe)} com a equipe</span></div>
<div class=bar><i class=eq style="width:${(100 * (b.equipe || 0)) / max}%"></i><i class=now style="width:${(100 * (b.mesAtual || 0)) / max}%"></i></div></div>`).join("");
const meses = [...new Set(L.tabela.map((x) => x.mes))].filter((m) => m >= "2026-01");
const nomeMes = (m) => ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"][+m.slice(5) - 1] + "/" + m.slice(2, 4);
const cel = (l, m) => L.tabela.find((x) => x.loja === l && x.mes === m) || {};
const tabelaLoja = (l) => `<h3>${NOME[l]}</h3><div class=scroll><table><thead><tr><th>Mês</th><th>Comissão/dia</th><th>Itens/dia</th><th>Ticket médio</th><th>Comissão por item</th><th>Fonte</th></tr></thead><tbody>${meses.map((m) => { const x = cel(l, m);
  return `<tr><td>${nomeMes(m)}${m === L.corte.slice(0, 7) ? " (até " + dataBR(L.corte) + ")" : ""}</td><td>${r$(x.comDia)}${x.parcial ? " *" : ""}</td><td>${n1(x.itensDia)}</td><td>${r$(x.ticket)}</td><td>${x.comPorItem == null ? "–" : "R$ " + n1(x.comPorItem.toFixed(2))}</td><td>${x.fonte ? (x.fonte === "planilha da equipe" ? "planilha" : "loja") + (x.parcial ? " (" + x.parcial + ")" : "") : "sem dado"}</td></tr>`; }).join("")}</tbody></table></div>`;
const t2025 = ["ml", "amazon", "shopee", "natura", "magalu"].map((l) => `<tr><td>${NOME[l]}</td>${[...Array(12)].map((_, i) => { const m = "2025-" + String(i + 1).padStart(2, "0"); return `<td>${r$(cel(l, m).comDia)}</td>`; }).join("")}</tr>`).join("");
const G = L.grupos, d = G.dias;
const html = `<!DOCTYPE html><html lang=pt-BR><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Faturamento Ofertas Maternas</title>
<meta name="claude:search" content="Levantamento único de vendas e comissão de afiliado das Ofertas Maternas por loja (Mercado Livre, Amazon, Shopee, Natura, Magalu), mês a mês desde 2025, com ticket médio, itens por dia e comissão por dia contra as bases fixas. Página de números com barras e tabelas, base das conversas sobre faturamento.">
<link rel=stylesheet href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Inter:wght@400;600&display=swap">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#07130d);--ink:light-dark(#0b0b10,#eef6f1);--mut:light-dark(#555b66,#9fb3a8);--line:light-dark(#e3e6ea,#1f3328);--g:#00a862;--mist:light-dark(#eafaf2,#0e2419);--red:light-dark(#c63d2f,#ff8a7a)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif;overflow-x:clip}
h1,h2,h3,.big{font-family:"Space Grotesk",system-ui,sans-serif;font-weight:700;line-height:1.08;margin:0}
h1{font-size:clamp(30px,5vw,48px)}h2{font-size:26px;margin-top:8px}h3{font-size:18px;margin:22px 0 8px}
.w{max-width:1240px;margin:0 auto;padding:0 clamp(16px,4vw,40px)}
header{padding:40px 0 28px}header p{color:var(--mut);max-width:70ch;margin:12px 0 0}
.band{background:var(--g);color:#fff;padding:28px 0}
.figs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:24px}
.figs div{border-left:2px solid rgba(255,255,255,.5);padding-left:14px}.figs span{display:block;font-size:14px;opacity:.9}.big{font-size:clamp(30px,4vw,44px)}
section{padding:34px 0;border-bottom:1px solid var(--line)}
.loja{margin:14px 0}.ln{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 16px}.ln span{color:var(--mut);font-size:14px}
.bar{position:relative;height:26px;background:var(--mist);border-radius:4px;margin-top:6px;overflow:hidden}.bar i{position:absolute;left:0;top:0;bottom:0}.bar .eq{background:light-dark(#c9eedb,#1c4a33)}.bar .now{background:var(--g);top:7px;bottom:7px}
.leg{font-size:13px;color:var(--mut)}.leg i{display:inline-block;width:12px;height:12px;vertical-align:-1px;margin:0 4px 0 10px;border-radius:2px}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:20px}
.card{background:var(--mist);padding:18px 20px;border-radius:6px}.card b{font-family:"Space Grotesk";font-size:22px}
table{border-collapse:collapse;width:100%;font-size:14px;font-variant-numeric:tabular-nums}th,td{text-align:right;padding:7px 10px;border-bottom:1px solid var(--line);white-space:nowrap}th:first-child,td:first-child{text-align:left}th{font-weight:600;color:var(--mut);font-size:13px}
.scroll{overflow-x:auto}ol{padding-left:20px}li{margin:6px 0;max-width:80ch}.warn{border-left:3px solid var(--red);padding:4px 0 4px 14px}
@media(max-width:600px){table{font-size:13px}}
</style></head><body>
<header class=w><h1>Dezembro está em ${r$(atual)} por dia, ${pct}% do que a equipe fazia</h1>
<p>Comissão de afiliado da conta inteira (grupos, bio, sites e Day), dia 1 a ${dataBR(L.corte)}. Todos os números desta página saem do mesmo script com as mesmas regras; nenhum número de conversa vale se não bater com ele.</p></header>
<div class=band><div class="w figs">
<div><span>Equipe manual (mar a ago/26)</span><b class=big>${r$(eq)}</b><span>por dia</span></div>
<div><span>Dezembro de 2025</span><b class=big>${r$(a25)}</b><span>por dia</span></div>
<div><span>Últimos 28 dias</span><b class=big>${r$(r28)}</b><span>por dia</span></div>
<div><span>Dezembro agora</span><b class=big>${r$(atual)}</b><span>por dia, ${pct}% da equipe</span></div></div></div>
<main class=w>
<section><h2>Por loja: agora contra a equipe</h2><p class=leg>comissão por dia<i style="background:var(--g)"></i>dezembro<i style="background:light-dark(#c9eedb,#1c4a33)"></i>equipe manual</p>${barras}</section>
<section><h2>Grupos e o resto da conta em dezembro</h2><div class=two>
<div class=card>Amazon: <b>${r$(G.amazon.total / d)}</b> por dia<br>grupos ${r$(G.amazon.grupos / d)} + bio e sites ${r$(G.amazon.resto / d)}</div>
<div class=card>Mercado Livre: <b>${r$((G.ml.grupos + G.ml.day + G.ml.outras) / d)}</b> por dia<br>grupos ${r$(G.ml.grupos / d)} + Day ${r$(G.ml.day / d)}</div></div>
<p class=leg>Separação só existe desde 20/11 (etiquetas por grupo). Shopee, Natura e Magalu são quase só grupos.</p></section>
<section><h2>Mês a mês em 2026</h2><p class=leg>Ticket médio = valor vendido dividido pelos itens. Antes da leitura da loja existir, só a comissão (planilha da equipe). * = mês sem leitura completa.</p>
${["ml", "amazon", "shopee", "natura", "magalu"].map(tabelaLoja).join("")}</section>
<section><h2>2025, comissão por dia</h2><div class=scroll><table><thead><tr><th>Loja</th>${["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"].map((m) => `<th>${m}</th>`).join("")}</tr></thead><tbody>${t2025}</tbody></table></div></section>
<section><h2>Regras deste levantamento</h2><ol>
<li>Faturamento = comissão. Venda cancelada fora, pendente dentro. Dia = dia de Brasília. O mês corrente vai até o último dia com as 5 leituras fechadas.</li>
<li>Bases fixas: equipe manual (média por dia de março a agosto de 2026), mesmo mês de 2025 e últimos 28 dias. Nenhuma outra base, nenhuma janela escolhida na hora.</li>
<li>Conta inteira por padrão. A planilha da equipe também era conta inteira (o Mercado Livre da planilha bate com a leitura da loja mês a mês).</li>
<li>Amazon: o total do dia é a linha da loja (manualdorec0c-20), que já inclui as etiquetas dos grupos. Nunca somar as duas.</li>
<li>Grupos separados só com etiqueta: Amazon mrnof*-20, Mercado Livre asofertasmaternas e mrnof*. O resto é bio, sites e Day.</li>
<li>Fonte por mês: leitura da loja quando cobre o mês inteiro; antes disso, a planilha da equipe.</li></ol>
<p class=warn>Correção de 18/12: nos relatórios de 17 e 18/12 a Amazon foi somada duas vezes (o total da loja mais as etiquetas dos grupos, que já estão dentro dele). O certo para 17/12 é R$ 117, não R$ 225; o total do dia foi R$ 241, não R$ 349. A comparação contra a média tinha o mesmo erro, então a conclusão "abaixo da base" continua.</p>
<p class=leg>Gerado em ${new Date(L.gerado).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} por scripts/garimpeira/levantamento.mjs.</p></section>
</main></body></html>`;
fs.writeFileSync(new URL("./.saida/levantamento.html", import.meta.url), html);
console.log("ok", html.length);
