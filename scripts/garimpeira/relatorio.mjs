// Garimpeira: relatório de volta. Mede (1) se os produtos que ela escolheu venderam e (2) como cada família está
// contra a semana anterior e contra a equipe manual. Só lê.
// Uso: node scripts/garimpeira/relatorio.mjs [--dias 7] [--motivos]   (as escolhas de HOJE sempre saem com o porquê)
import fs from "fs";
import { todos } from "./_db.mjs";
import { familiaDoTitulo, norm } from "./categorias.mjs";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const DIAS = +arg("--dias", 7);
const MOTIVOS = process.argv.includes("--motivos");
const hojeBRT = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const R = (v) => "R$ " + Number(v || 0).toFixed(2).replace(".", ",");
const STOP = new Set("de da do das dos para com sem e o a os as em por kit un unidades unidade und pacote pack bebe infantil baby premium".split(" "));
const tokens = (s) => new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
const parecido = (a, b) => { const A = tokens(a), B = tokens(b); if (!A.size || !B.size) return 0; let c = 0; for (const t of A) if (B.has(t)) c++; return c / Math.min(A.size, B.size); };
const iso = (n) => new Date(Date.now() - n * 86400e3).toISOString();

// vendas por item (ML e Shopee têm data por venda; Amazon só por mês, entra à parte)
const vendas = (await todos(`affiliate_sales?select=source,sold_at,product_name,units,commission,status&source=in.(ml,shopee)&sold_at=gte.${iso(2 * DIAS + 1)}`))
  .filter((v) => v.product_name && !/cancel/i.test(v.status || ""));
const amz = await todos(`affiliate_sales?select=product_name,units,commission,period_start&source=eq.amazon&period_start=gte.${iso(40).slice(0, 10)}`);

// 1) escolhas da garimpeira
const esc = await todos(`offers?select=id,title,platform,price_current,status,promo_meta&promo_meta->garimpeira=not.is.null&created_at=gte.${iso(60)}`);
const escolhas = (await todos(`offers?select=id,title,platform,price_current,status,promo_meta&promo_meta->garimpeira->>dia=gte.${iso(DIAS).slice(0, 10)}`));
const vistos = new Set(); const lista = [...escolhas, ...esc].filter((o) => !vistos.has(o.id) && vistos.add(o.id) && o.promo_meta?.garimpeira?.dia >= iso(DIAS).slice(0, 10));
console.log(`ESCOLHAS DA GARIMPEIRA (últimos ${DIAS} dias): ${lista.length}`);
let totU = 0, totC = 0;
for (const o of lista.sort((a, b) => String(a.promo_meta.garimpeira.hora || a.promo_meta.garimpeira.dia).localeCompare(String(b.promo_meta.garimpeira.hora || b.promo_meta.garimpeira.dia)))) {
  const g = o.promo_meta.garimpeira;
  let u = 0, c = 0;
  if (o.platform === "amazon") { for (const v of amz) if (parecido(o.title, v.product_name) >= 0.7) { u += v.units || 0; c += Number(v.commission) || 0; } }
  else for (const v of vendas) if (v.source === o.platform && v.sold_at >= g.hora && parecido(o.title, v.product_name) >= 0.7) { u += v.units || 1; c += Number(v.commission) || 0; }
  totU += u; totC += c;
  const hBRT = g.hora ? new Date(new Date(g.hora).getTime() - 3 * 3600e3).toISOString().slice(11, 16) : '';
  console.log(`${g.dia} ${hBRT} ${o.platform.padEnd(6)} ${o.status.padEnd(9)} ${u ? `✅ ${u} vendidos ${R(c)}` : "· sem venda ainda"}${o.platform === "amazon" ? " (Amazon = mês inteiro, não só depois do post)" : ""} · ${o.title.slice(0, 60)}`);
  if (MOTIVOS || g.dia === hojeBRT) console.log(`      por quê: ${(g.pros || []).join("; ")}${g.curadoria ? " · " + g.curadoria : ""}`);
}
console.log(`Total casado: ${totU} unidades, ${R(totC)} de comissão (ML/Shopee só depois do horário do post).`);

// 2) famílias: últimos N dias × N dias anteriores (ML + Shopee) × equipe
const cerebro = JSON.parse(fs.readFileSync(new URL("./.saida/cerebro.json", import.meta.url), "utf8"));
const fam = {};
for (const v of vendas) { const f = familiaDoTitulo(v.product_name); const x = (fam[f] ??= { agora: 0, antes: 0, com: 0 }); if (v.sold_at >= iso(DIAS)) { x.agora += v.units || 1; x.com += Number(v.commission) || 0; } else x.antes += v.units || 1; }
console.log(`\nFAMÍLIAS (ML+Shopee, ${DIAS}d × ${DIAS}d antes) | equipe un/sem (conta inteira, todas as lojas)`);
for (const [f, x] of Object.entries(fam).sort((a, b) => b[1].agora - a[1].agora).slice(0, 18)) {
  const e = cerebro.familias.find((y) => y.familia === f)?.equipe?.vendas_semana;
  const seta = x.agora > x.antes * 1.15 ? "subiu" : x.agora < x.antes * 0.85 ? "caiu" : "igual";
  console.log(`${f.slice(0, 40).padEnd(40)} ${String(x.agora).padStart(4)} (${seta}, antes ${x.antes}) ${R(x.com).padStart(10)} | equipe ${e ? Math.round(e) : "-"}`);
}
