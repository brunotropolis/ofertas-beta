// Cérebro da garimpeira v1: junta os posts da equipe (exportação do WhatsApp), a planilha de categorias e as vendas por
// produto. Saída: .saida/cerebro.json (máquina) + CEREBRO.md (pra ler). Rodar depois do ler_export.mjs.
import fs from "fs";
import { todos } from "./_db.mjs";
import { familiaDoRotulo, familiaDoTitulo, norm, FAMILIAS } from "./categorias.mjs";

const posts = JSON.parse(fs.readFileSync(new URL("./.saida/posts_equipe.json", import.meta.url), "utf8"));
const FIM_EQUIPE = "2026-10-16", INI_EQUIPE = "2026-02-11";
const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const diasAtras = (n) => new Date(Date.now() - 3 * 3600e3 - n * 86400e3).toISOString().slice(0, 10);
const INI_AGORA = diasAtras(28);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[Math.floor(s.length / 2)].toFixed(2); };
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const STOP = new Set("de da do das dos para com sem e o a os as em por kit un unidades unidade und pacote pack bebe infantil baby premium".split(" "));
const tokens = (s) => new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
const chave = (s) => [...tokens(s)].slice(0, 5).join(" ");

// ---------- posts: equipe x painel ----------
const equipe = posts.filter((p) => p.dt.slice(0, 10) >= INI_EQUIPE && p.dt.slice(0, 10) <= FIM_EQUIPE);
const agora = posts.filter((p) => p.dt.slice(0, 10) >= INI_AGORA);
const diasEq = new Set(equipe.map((p) => p.dt.slice(0, 10))).size;
const diasAg = new Set(agora.map((p) => p.dt.slice(0, 10))).size || 1;
const F = {};
const f = (k) => (F[k] ??= { familia: k, eq: { posts: 0, lojas: {}, precos: [], cupom: 0, horas: Array(24).fill(0), produtos: {} }, ag: { posts: 0, lojas: {}, precos: [], cupom: 0 }, vendas_ag: { und: 0, comissao: 0, lojas: {} }, planilha: { und: 0, lojas: {}, meses: Array(12).fill(0) } });
for (const p of equipe) {
  const x = f(p.familia).eq; x.posts++; x.lojas[p.loja] = (x.lojas[p.loja] || 0) + 1; if (p.preco) x.precos.push(p.preco); if (p.cupom) x.cupom++;
  x.horas[+p.dt.slice(11, 13)]++;
  if (p.tipo === "produto") { const k = chave(p.titulo); if (k) { const r = (x.produtos[k] ??= { titulo: p.titulo, n: 0, lojas: {}, precos: [], dias: new Set() }); r.n++; r.lojas[p.loja] = (r.lojas[p.loja] || 0) + 1; if (p.preco) r.precos.push(p.preco); r.dias.add(p.dt.slice(0, 10)); } }
}
for (const p of agora) { const x = f(p.familia).ag; x.posts++; x.lojas[p.loja] = (x.lojas[p.loja] || 0) + 1; if (p.preco) x.precos.push(p.preco); if (p.cupom) x.cupom++; }

// ---------- planilha da equipe (quantidade vendida por categoria, mesma janela da equipe) ----------
const cat = await todos(`ofertas_historico_categorias?select=semana_inicio,mes,categoria,loja,qtd&semana_inicio=gte.${INI_EQUIPE}&semana_inicio=lte.${FIM_EQUIPE}`);
const semEq = new Set(cat.map((c) => c.semana_inicio)).size;
const catTudo = await todos("ofertas_historico_categorias?select=mes,categoria,qtd");
for (const c of cat) { const x = f(familiaDoRotulo(c.categoria)).planilha; x.und += c.qtd; x.lojas[c.loja] = (x.lojas[c.loja] || 0) + c.qtd; }
for (const c of catTudo) f(familiaDoRotulo(c.categoria)).planilha.meses[c.mes - 1] += c.qtd;

// ---------- vendas agora (últimas 4 semanas; Amazon = novembro por produto, em régua de 4 semanas) ----------
const vendas = await todos(`affiliate_sales?select=source,sold_at,period_start,product_name,gross_value,units,commission,status&or=(sold_at.gte.${INI_AGORA},and(source.eq.amazon,period_start.gte.2026-11-01))`);
let undAg = 0;
for (const v of vendas) {
  if (/cancel/i.test(v.status || "") || /^Outros/.test(v.product_name || "")) continue;
  const peso = v.source === "amazon" ? 28 / 30 : 1, u = (v.units || 1) * peso;
  const x = f(familiaDoTitulo(v.product_name)).vendas_ag; x.und += u; x.comissao += (v.commission || 0) * peso; x.lojas[v.source] = (x.lojas[v.source] || 0) + u; undAg += u;
}

// ---------- produto que a equipe postava e que VENDEU (ML venda a venda, mar a out) ----------
const ml = await todos(`affiliate_sales?select=product_name,units,commission,gross_value,sold_at,status&source=eq.ml&sold_at=gte.2026-03-15&sold_at=lte.${FIM_EQUIPE}T23:59:59`);
const mlProd = {};
for (const v of ml) { if (/cancel/i.test(v.status || "")) continue; const k = chave(v.product_name); const r = (mlProd[k] ??= { nome: v.product_name, und: 0, comissao: 0, tk: tokens(v.product_name) }); r.und += v.units || 1; r.comissao += v.commission || 0; }
const mlLista = Object.values(mlProd);
const parecido = (a, b) => { let i = 0; for (const w of a) if (b.has(w)) i++; return i / Math.max(1, Math.min(a.size, b.size)); };

// ---------- monta ----------
const totPlan = Object.values(F).reduce((a, x) => a + x.planilha.und, 0);
const totPostEq = equipe.filter((p) => p.tipo === "produto").length;
const linhas = Object.values(F).filter((x) => x.familia !== "Cupom").map((x) => {
  const fx = FAMILIAS.find((y) => y.familia === x.familia) || {};
  const vendeSemana = x.planilha.und / semEq, postsDiaEq = x.eq.posts / diasEq, postsDiaAg = x.ag.posts / diasAg;
  const campeoes = Object.values(x.eq.produtos).sort((a, b) => b.dias.size - a.dias.size).slice(0, 8).map((r) => {
    const tk = tokens(r.titulo); const venda = mlLista.filter((m) => parecido(tk, m.tk) >= 0.6).reduce((a, m) => ({ und: a.und + m.und, comissao: a.comissao + m.comissao }), { und: 0, comissao: 0 });
    return { produto: r.titulo.slice(0, 90), dias_postado: r.dias.size, lojas: r.lojas, preco_mediano: med(r.precos), ml_vendido_mar_out: Math.round(venda.und), ml_comissao: Math.round(venda.comissao) };
  });
  return {
    familia: x.familia, fase: fx.fase || "",
    equipe: { vendas_semana: +vendeSemana.toFixed(1), pct_vendas: pct(x.planilha.und, totPlan), posts_dia: +postsDiaEq.toFixed(2), pct_posts: pct(x.eq.posts, totPostEq), vendas_por_post: postsDiaEq ? +(vendeSemana / (postsDiaEq * 7)).toFixed(2) : null, preco_mediano: med(x.eq.precos), pct_com_cupom: pct(x.eq.cupom, x.eq.posts), lojas_post: x.eq.lojas, lojas_venda: x.planilha.lojas, horas_pico: x.eq.horas.map((v, h) => [h, v]).sort((a, b) => b[1] - a[1]).slice(0, 3).map((y) => y[0]) },
    meses_fortes: x.planilha.meses.map((v, m) => [m + 1, v]).sort((a, b) => b[1] - a[1]).slice(0, 3).map((y) => y[0]),
    agora: { posts_dia: +postsDiaAg.toFixed(2), preco_mediano: med(x.ag.precos), pct_com_cupom: pct(x.ag.cupom, x.ag.posts), lojas_post: x.ag.lojas, vendas_semana: +(x.vendas_ag.und / 4).toFixed(1), comissao_4sem: Math.round(x.vendas_ag.comissao), lojas_venda: Object.fromEntries(Object.entries(x.vendas_ag.lojas).map(([k, v]) => [k, Math.round(v)])) },
    campeoes_da_equipe: campeoes,
  };
}).sort((a, b) => b.equipe.vendas_semana - a.equipe.vendas_semana);

const out = { gerado_em: hoje, janelas: { equipe: `${INI_EQUIPE} a ${FIM_EQUIPE}: ${equipe.length} posts em ${diasEq} dias; planilha ${semEq} semanas`, agora: `${INI_AGORA} a ${hoje}: ${agora.length} posts (grupo #5) em ${diasAg} dias; vendas ML/Shopee por venda + Amazon de novembro` }, totais: { equipe_posts_dia: +(equipe.length / diasEq).toFixed(1), agora_posts_dia: +(agora.length / diasAg).toFixed(1), equipe_vendas_semana: Math.round(totPlan / semEq), agora_vendas_semana: Math.round(undAg / 4), equipe_pct_cupom: pct(equipe.filter((p) => p.cupom).length, equipe.length), agora_pct_cupom: pct(agora.filter((p) => p.cupom).length, agora.length), equipe_lojas: Object.fromEntries(Object.entries(equipe.reduce((a, p) => ((a[p.loja] = (a[p.loja] || 0) + 1), a), {})).map(([k, v]) => [k, pct(v, equipe.length)])), agora_lojas: Object.fromEntries(Object.entries(agora.reduce((a, p) => ((a[p.loja] = (a[p.loja] || 0) + 1), a), {})).map(([k, v]) => [k, pct(v, agora.length)])) }, familias: linhas };
fs.writeFileSync(new URL("./.saida/cerebro.json", import.meta.url), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out.janelas), "\n", JSON.stringify(out.totais));
for (const l of linhas.slice(0, 34)) console.log(`${l.familia.slice(0, 40).padEnd(40)} EQUIPE ${String(l.equipe.posts_dia).padStart(5)} p/d ${String(l.equipe.vendas_semana).padStart(5)} v/sem ${String(l.equipe.vendas_por_post).padStart(5)} v/post R$${l.equipe.preco_mediano} cupom ${l.equipe.pct_com_cupom}% | AGORA ${String(l.agora.posts_dia).padStart(5)} p/d ${String(l.agora.vendas_semana).padStart(5)} v/sem R$${l.agora.preco_mediano} cupom ${l.agora.pct_com_cupom}%`);
