// Gera scripts/garimpeira/CEREBRO.md (legível) a partir de .saida/cerebro.json.
// Só números agregados (sem telefone, sem texto de post), pode ir pro git.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const c = JSON.parse(fs.readFileSync(path.join(dir, ".saida", "cerebro.json"), "utf8"));
const t = c.totais;
const r = (v) => (v == null ? "-" : "R$ " + Math.round(v));
const n = (v) => (v == null ? "-" : String(Math.round(v * 10) / 10));
const fam = c.familias.filter((f) => f.familia !== "Outros" && f.familia !== "Fralda (tamanho ?)");

let md = `# Cérebro da garimpeira (v1)

Gerado em ${c.gerado_em.slice(0, 10)} por \`node scripts/garimpeira/cerebro.mjs && node scripts/garimpeira/resumo.mjs\`.

**Duas eras comparadas:** equipe manual (${JSON.stringify(c.janelas?.equipe ?? "11/02 a 16/10/2026").replace(/[{}"]/g, "")}, posts do export do WhatsApp + unidades da planilha da equipe) × agora (últimos 28 dias, posts do painel + vendas das plataformas).
Unidades da planilha = conta inteira. Ler como direção, não como número exato.

## Visão geral
| | Equipe | Agora |
|---|---|---|
| Posts por dia (grupo #1) | ${t.equipe_posts_dia} | ${t.agora_posts_dia} |
| Unidades vendidas por semana | ${t.equipe_vendas_semana} | ${t.agora_vendas_semana} |
| % posts com cupom | ${t.equipe_pct_cupom}% | ${t.agora_pct_cupom}% |
| Mix de lojas nos posts | ${Object.entries(t.equipe_lojas).filter(([, v]) => v).map(([k, v]) => `${k} ${v}%`).join(", ")} | ${Object.entries(t.agora_lojas).filter(([, v]) => v).map(([k, v]) => `${k} ${v}%`).join(", ")} |

## Por família (ordem: o que a equipe mais vendia)
| Família | Fase | Un/sem equipe | Un/sem agora | Posts/dia eq > agora | Un por post (eq) | Preço mediano eq > agora | Meses fortes |
|---|---|---|---|---|---|---|---|
`;
for (const f of fam) {
  const e = f.equipe || {}, a = f.agora || {};
  md += `| ${f.familia} | ${f.fase} | ${n(e.vendas_semana)} | ${n(a.vendas_semana)} | ${n(e.posts_dia)} > ${n(a.posts_dia)} | ${n(e.vendas_por_post)} | ${r(e.preco_mediano)} > ${r(a.preco_mediano)} | ${(f.meses_fortes || []).join(", ")} |\n`;
}

const caiu = fam
  .filter((f) => f.equipe?.vendas_semana >= 5 && f.agora?.vendas_semana != null)
  .map((f) => ({ f, q: f.agora.vendas_semana / f.equipe.vendas_semana }))
  .sort((a, b) => a.q - b.q)
  .slice(0, 8);
md += `\n## Onde mais perdemos (un/semana agora ÷ equipe)\n`;
for (const { f, q } of caiu) md += `- **${f.familia}**: ${n(f.equipe.vendas_semana)} > ${n(f.agora.vendas_semana)} (${Math.round(q * 100)}%). Preço mediano do post ${r(f.equipe.preco_mediano)} > ${r(f.agora.preco_mediano)}.\n`;

md += `\n## Campeões da equipe (mais dias postados) por família\nML vendeu = unidades no ML de mar a out casadas pelo nome (aproximado, conferir antes de usar).\n`;
for (const f of fam.slice(0, 24)) {
  const cs = (f.campeoes_da_equipe || []).slice(0, 5);
  if (!cs.length) continue;
  md += `\n### ${f.familia}\n`;
  for (const p of cs) md += `- ${p.produto.replace(/[^\p{L}\p{N}\s.,%&()/+\-'’!]/gu, "").trim().slice(0, 80)} · ${p.dias_postado} dias · ${Object.keys(p.lojas).join("/")} · ${r(p.preco_mediano)} · ML vendeu ${p.ml_vendido_mar_out}\n`;
}

md += `
## Lições pra seleção diária (v1, a confirmar com venda)
1. Volta o básico barato de recém-nascido: fralda RN e P em pacote pequeno (R$ 20 a 40), algodão, lenço, pomada, absorvente de seio. A equipe vendia muito disso e hoje o preço do post subiu.
2. Livro infantil barato (box até R$ 40) tinha a melhor venda por post e sumiu.
3. Roupa de bebê barata (body, meia, mijão até R$ 60), forte na Shopee.
4. Passeio e casa: o preço do post dobrou. Voltar pra faixa da equipe (canguru ~R$ 100, não carrinho de R$ 440).
5. Mamadeira/alimentação: a equipe postava 2,8x mais (leite em pó, composto lácteo, kit silicone, cadeira portátil).
6. Magalu (7%) e Natura (4%) eram parte do mix e hoje estão em zero.
`;

fs.writeFileSync(path.join(dir, "CEREBRO.md"), md);
console.log("CEREBRO.md:", md.length, "chars");
