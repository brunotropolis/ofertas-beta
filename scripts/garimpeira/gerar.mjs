// Gera o caderno da garimpeira: o que vendia na era manual (planilha da equipe) x o que vende e o que postamos agora.
import fs from "fs";
import { todos } from "./_db.mjs";
import { FAMILIAS, familiaDoRotulo, familiaDoTitulo, norm } from "./categorias.mjs";
const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const diasAtras = (n) => new Date(Date.now() - 3 * 3600e3 - n * 86400e3).toISOString().slice(0, 10);
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[Math.floor(s.length / 2)].toFixed(2); };
const fam = {}; const F = (f) => (fam[f] ??= { familia: f, manual: { und: 0, und2026: 0, sem2026: new Set(), lojas: {}, meses: Array(12).fill(0) }, agora: { und: 0, lojas: {}, precos: {}, comissao: 0, produtos: {} }, posts: { equipe: 0, agora: 0, precosEquipe: [], exemplosEquipe: {} } });

// 1) planilha da equipe (semana x categoria x loja, quantidade)
const cat = await todos("ofertas_historico_categorias?select=ano,mes,semana_inicio,categoria,loja,qtd");
const semanas2026 = new Set();
for (const x of cat) {
  const f = F(familiaDoRotulo(x.categoria)).manual; f.und += x.qtd; f.lojas[x.loja] = (f.lojas[x.loja] || 0) + x.qtd; f.meses[x.mes - 1] += x.qtd;
  if (x.ano === 2026 && x.semana_inicio >= "2026-01-01" && x.semana_inicio < "2026-10-01") { f.und2026 += x.qtd; semanas2026.add(x.semana_inicio); }
}
const nSem2026 = semanas2026.size;

// 2) vendas reais por produto, últimas 4 semanas (ML venda a venda, Shopee item a item; Amazon por produto no mês de novembro)
const ini = diasAtras(28);
const vendas = await todos(`affiliate_sales?select=source,sold_at,period_start,period_end,product_name,gross_value,units,commission,status&or=(sold_at.gte.${ini},and(source.eq.amazon,period_start.gte.2026-11-01))`);
let undAgora = 0;
for (const v of vendas) {
  if (/cancel/i.test(v.status || "")) continue;
  if (v.source === "amazon" && /^Outros/.test(v.product_name || "")) continue;
  const u = v.units || 1; const f = F(familiaDoTitulo(v.product_name)).agora;
  const peso = v.source === "amazon" ? 28 / 30 : 1; // Amazon é o mês de novembro inteiro: põe na mesma régua de 4 semanas
  f.und += u * peso; undAgora += u * peso; f.lojas[v.source] = (f.lojas[v.source] || 0) + u * peso; f.comissao += (v.commission || 0) * peso;
  if (v.gross_value && u) (f.precos[v.source] ??= []).push(v.gross_value / u);
  const k = (v.product_name || "").slice(0, 70); const p = (f.produtos[k] ??= { und: 0, comissao: 0, loja: v.source }); p.und += u * peso; p.comissao += (v.commission || 0) * peso;
}

// 3) posts no grupo #1: equipe (04/08 a 16/10, sem link do painel) x agora (últimos 28 dias)
const G1 = "120363345689119695@g.us";
const an = await todos(`anuncios?select=posted_at,product_raw,raw&group_id=eq.${G1}&posted_at=gte.2026-08-04`);
let diasEquipe = new Set(), postsAgoraTot = 0, postsEquipeTot = 0;
for (const a of an) {
  const t = a.raw?.texto || a.product_raw || ""; const titulo = (t.match(/\*([^*]{8,})\*/) || [])[1] || a.product_raw || t.slice(0, 120);
  const d = a.posted_at.slice(0, 10); const f = F(familiaDoTitulo(titulo)).posts;
  const doPainel = /\/l\/|lnks\.app\.br|Compre em:/.test(t);
  if (d <= "2026-10-16" && !doPainel) { f.equipe++; postsEquipeTot++; diasEquipe.add(d); const pr = (t.match(/Por:?\s*\*?\s*R\$\s*([\d.]+,\d{2})/) || [])[1]; if (pr) f.precosEquipe.push(+pr.replace(".", "").replace(",", ".")); const k = titulo.slice(0, 60); f.exemplosEquipe[k] = (f.exemplosEquipe[k] || 0) + 1; }
  else if (d >= ini) { f.agora++; postsAgoraTot++; }
}

// 4) monta o caderno
const totManual2026 = Object.values(fam).reduce((a, f) => a + f.manual.und2026, 0);
const linhas = Object.values(fam).map((f) => {
  const fx = FAMILIAS.find((x) => x.familia === f.familia) || {};
  const semManual = f.manual.und2026 / nSem2026, semAgora = f.agora.und / 4;
  const pico = f.manual.meses.map((v, i) => [i + 1, v]).sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]);
  return {
    familia: f.familia, fase: fx.fase || "", 
    manual_und_semana: +semManual.toFixed(1), manual_pct: +(100 * f.manual.und2026 / totManual2026).toFixed(1),
    manual_lojas: Object.fromEntries(Object.entries(f.manual.lojas).map(([k, v]) => [k, Math.round(100 * v / f.manual.und)])),
    meses_pico: pico,
    agora_und_semana: +semAgora.toFixed(1), agora_pct: +(100 * f.agora.und / undAgora).toFixed(1),
    agora_lojas: Object.fromEntries(Object.entries(f.agora.lojas).map(([k, v]) => [k, Math.round(v)])),
    variacao_pct: semManual ? Math.round(100 * (semAgora - semManual) / semManual) : null,
    comissao_4sem: Math.round(f.agora.comissao),
    preco_vendido: Object.fromEntries(Object.entries(f.agora.precos).map(([k, v]) => [k, med(v)])),
    posts_equipe_dia: +(f.posts.equipe / diasEquipe.size).toFixed(2), posts_agora_dia: +(f.posts.agora / 28).toFixed(2),
    preco_post_equipe: med(f.posts.precosEquipe),
    exemplos_equipe: Object.entries(f.posts.exemplosEquipe).sort((a, b) => b[1] - a[1]).slice(0, 5).map((x) => x[0]),
    top_vendidos_agora: Object.entries(f.agora.produtos).sort((a, b) => b[1].und - a[1].und).slice(0, 5).map(([k, p]) => `${k} (${Math.round(p.und)} un, ${p.loja})`),
  };
}).sort((a, b) => b.manual_und_semana - a.manual_und_semana);
const out = { gerado_em: hoje, janelas: { manual: `planilha da equipe, ${nSem2026} semanas de jan a set/2026`, agora: `${ini} a ${hoje} (ML e Shopee por venda; Amazon = produtos de novembro em régua de 4 semanas)`, posts_equipe: `${diasEquipe.size} dias (04/08 a 16/10)`, posts_agora: "últimos 28 dias, grupo #1" }, totais: { manual_und_semana: Math.round(totManual2026 / nSem2026), agora_und_semana: Math.round(undAgora / 4), posts_equipe_dia: +(postsEquipeTot / diasEquipe.size).toFixed(1), posts_agora_dia: +(postsAgoraTot / 28).toFixed(1) }, familias: linhas };
fs.mkdirSync(".saida", { recursive: true });
fs.writeFileSync(".saida/caderno.json", JSON.stringify(out, null, 1));
console.log(JSON.stringify(out.janelas), JSON.stringify(out.totais));
for (const l of linhas) console.log(`${l.familia.padEnd(52)} manual ${String(l.manual_und_semana).padStart(5)}/sem (${l.manual_pct}%) | agora ${String(l.agora_und_semana).padStart(5)}/sem (${l.agora_pct}%) ${l.variacao_pct ?? ""}% | posts equipe ${l.posts_equipe_dia}/d agora ${l.posts_agora_dia}/d | preço post equipe ${l.preco_post_equipe} vendido ${JSON.stringify(l.preco_vendido)}`);
