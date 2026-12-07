// Grava no banco o que os leitores de página baixaram (leitor_amazon.json, leitor_magalu.json, leitor_natura.json
// na pasta Downloads) e lê a Awin pela API oficial. Roda depois dos *.page.js (ver LEIA.md nesta pasta).
// Uso: node scripts/leitor-lojas/gravar.mjs [--so awin|amazon|magalu|natura]
// Cada loja imprime o total gravado pra conferir com o total da tela. Arquivo com mais de 6 h é ignorado (leitura velha).
import fs from "fs";

const env = Object.fromEntries(
  fs.readFileSync("D:/CLAUDE/.env.meta", "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1")]; })
);
const U = env.SUPABASE_URL_OFERTAS_BETA, K = env.SUPABASE_SERVICE_ROLE_OFERTAS_BETA;
const H = { apikey: K, Authorization: `Bearer ${K}`, "Content-Type": "application/json" };
const DOWN = "C:/Users/bruno/Downloads/";
const so = process.argv.includes("--so") ? process.argv[process.argv.indexOf("--so") + 1] : null;
const n = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const agora = new Date().toISOString();
const brl = (v) => "R$ " + v.toFixed(2);

const upsert = async (tabela, conflito, rows) => {
  for (let i = 0; i < rows.length; i += 500) {
    const r = await fetch(`${U}/rest/v1/${tabela}?on_conflict=${conflito}`, { method: "POST", headers: { ...H, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows.slice(i, i + 500)) });
    if (!r.ok) throw new Error(`${tabela} ${r.status} ${await r.text()}`);
  }
};
/** arquivo mais novo da loja na pasta Downloads (o Chrome numera os repetidos: "leitor_x (3).json") */
const ENTRADA = "D:/CLAUDE/ofertas-beta/scripts/leitor-lojas/.entrada/";
const arquivo = (loja) => {
  // Magalu e Natura: o agente salva o retorno do leitor em .entrada/ (a página não consegue baixar arquivo)
  const e = ENTRADA + "leitor_" + loja + ".json";
  if (fs.existsSync(e)) { const horas = (Date.now() - fs.statSync(e).mtimeMs) / 3600e3; const d = JSON.parse(fs.readFileSync(e, "utf8")); fs.unlinkSync(e); if (horas <= 6) return d; console.log(loja + ": arquivo de entrada velho (" + horas.toFixed(0) + " h), ignorado"); }
  const fs2 = fs.readdirSync(DOWN).filter((x) => new RegExp(`^leitor_${loja}( \\(\\d+\\))?\\.json$`).test(x)).map((x) => ({ x, t: fs.statSync(DOWN + x).mtimeMs })).sort((a, b) => b.t - a.t);
  if (!fs2.length) return null;
  const horas = (Date.now() - fs2[0].t) / 3600e3;
  if (horas > 6) { console.log(`${loja}: último arquivo tem ${horas.toFixed(0)} h, ignorado (rodar o leitor de página de novo)`); return null; }
  const dados = JSON.parse(fs.readFileSync(DOWN + fs2[0].x, "utf8"));
  for (const f of fs2) fs.unlinkSync(DOWN + f.x); // não deixa cópia na pasta de downloads
  return dados;
};
const ST_MAGALU = (s) => (/cancel/i.test(s) ? "CANCELLED" : /faturad|entreg/i.test(s) ? "CONFIRMED" : "PENDING");
const ST_NATURA = (s) => (/cancel/i.test(s) ? "CANCELLED" : /entreg|nota fiscal/i.test(s) ? "CONFIRMED" : "PENDING");
const resumo = [];

if (!so || so === "magalu") {
  const d = arquivo("magalu");
  if (d) {
    const rows = d.rows.map((r) => ({ source: "magalu", external_id: r.id, sold_at: `${r.dia}T12:00:00.000-03:00`, product_name: r.produto, store: "manualdorn", gross_value: r.valor, units: 1, commission: r.comissao, status: ST_MAGALU(r.status), sale_type: r.app ? "App do Magalu" : "Site", synced_at: agora }));
    await upsert("affiliate_sales", "source,external_id", rows);
    resumo.push(`magalu: ${rows.length} pedidos gravados, ${brl(rows.filter((r) => r.status !== "CANCELLED").reduce((a, r) => a + r.commission, 0))} válidos`);
  } else resumo.push("magalu: SEM LEITURA nova");
}

if (!so || so === "natura") {
  const d = arquivo("natura");
  if (d) {
    const rows = d.rows.map((r) => ({ source: "natura", external_id: r.id, sold_at: `${r.dia}T12:00:00.000-03:00`, product_name: `Pedido ${String(r.marca || "").toLowerCase()}`, store: String(r.marca || "natura").toLowerCase(), gross_value: r.valor, units: 1, commission: r.comissao, status: ST_NATURA(r.status), sale_type: r.origem, raw: { status_loja: r.status }, synced_at: agora }));
    await upsert("affiliate_sales", "source,external_id", rows);
    resumo.push(`natura: ${rows.length} vendas gravadas, ${brl(rows.filter((r) => r.status !== "CANCELLED").reduce((a, r) => a + r.commission, 0))} válidos`);
  } else resumo.push("natura: SEM LEITURA nova");
}

if (!so || so === "amazon") {
  const d = arquivo("amazon");
  if (d && d.erros?.length) resumo.push(`amazon: leitura veio com erro (${d.erros.join("; ")}), nada gravado`);
  else if (d) {
    const tag = d.loja;
    // 07/12: sem a loja da tela conferida (leitor antigo) ou com loja diferente, não grava a Amazon.
    if (d.loja_tela !== tag) throw new Error(`amazon: o arquivo foi lido com a tela na loja ${d.loja_tela || "desconhecida"}, não em ${tag}. Rodar de novo com o seletor na loja certa.`);
    for (const [mes, M] of Object.entries(d.meses)) {
      // por dia (painel da Amazon): alimenta semanas e o total do mês
      const dias = M.dias.map((r) => ({ fonte: "amazon", tag, dia: String(r.day || r.date || "").slice(0, 10), cliques: n(r.clicks), vendas: n(r.total_ordered_items), comissao: n(r.total_earnings) })).filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.dia));
      if (dias.length !== M.dias.length) throw new Error(`amazon ${mes}: campo do dia mudou (${Object.keys(M.dias[0] || {}).join(",")})`);
      await upsert("afiliado_etiquetas_diario", "fonte,tag,dia", dias);
      const totalMes = dias.reduce((a, r) => a + r.comissao, 0), pedidos = dias.reduce((a, r) => a + r.vendas, 0);
      // por produto do link no mês: troca o balde do mês inteiro
      const prod = M.produtos.filter((r) => r[0] && (n(r[10]) || n(r[4]) || n(r[3]))).map((r) => ({ source: "amazon", external_id: `${tag}:${r[0]}:${M.ini}:mes`, sold_at: null, period_start: M.ini, period_end: M.fim, product_name: r[1] && r[1] !== "-" ? r[1] : r[0], category: r[2] && r[2] !== "-" ? r[2] : "Outras", store: tag, gross_value: n(r[5]), units: n(r[4]), clicks: n(r[3]), commission: n(r[10]), status: "CONFIRMED", raw: { visao: "produto do link", enviados: n(r[6]), devolvidos: n(r[7]), comissao_devolvida: n(r[9]) }, synced_at: agora }));
      const visivel = prod.reduce((a, r) => a + r.commission, 0);
      prod.push({ source: "amazon", external_id: `${tag}:Other:${M.ini}:mes`, sold_at: null, period_start: M.ini, period_end: M.fim, product_name: "Outros produtos (Amazon)", category: "Outras", store: tag, gross_value: 0, units: Math.max(0, pedidos - prod.reduce((a, r) => a + r.units, 0)), clicks: null, commission: +(totalMes - visivel).toFixed(2), status: "CONFIRMED", raw: { visao: "resto oculto: total por dia menos os produtos visíveis" }, synced_at: agora });
      const del = await fetch(`${U}/rest/v1/affiliate_sales?source=eq.amazon&store=eq.${tag}&period_start=eq.${M.ini}`, { method: "DELETE", headers: H });
      if (!del.ok) throw new Error(`amazon apagar balde ${del.status}`);
      await upsert("affiliate_sales", "source,external_id", prod);
      resumo.push(`amazon ${mes} (até ${M.fim}): ${dias.length} dias, ${brl(totalMes)} no mês, ${prod.length - 1} produtos visíveis (${brl(visivel)})`);
    }
    const tags = d.tags.filter((r) => /^mrnof/.test(r[1] || "")).map((r) => ({ fonte: "amazon", tag: r[1], dia: r[0], cliques: n(r[2]), vendas: n(r[3]), comissao: n(r[4]) }));
    if (tags.length) await upsert("afiliado_etiquetas_diario", "fonte,tag,dia", tags);
    resumo.push(`amazon campanhas: ${tags.length} linhas`);
  } else resumo.push("amazon: SEM LEITURA nova");
}

if (!so || so === "awin") {
  // API oficial (publisher). Janela máxima de 31 dias por chamada: lê os últimos 60 dias em 2 pedaços.
  try {
    const HA = { Authorization: `Bearer ${env.AWIN_TOKEN}` };
    const contas = ((await (await fetch("https://api.awin.com/accounts", { headers: HA })).json()).accounts || []).filter((a) => a.accountType === "publisher");
    const dia = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);
    const rows = [];
    for (const c of contas) for (const [a, b] of [[60, 31], [30, 0]]) {
      const u = `https://api.awin.com/publishers/${c.accountId}/transactions/?startDate=${dia(Date.now() - a * 86400e3)}T00%3A00%3A00&endDate=${dia(Date.now() - b * 86400e3)}T23%3A59%3A59&timezone=America/Sao_Paulo&dateType=transaction`;
      const j = await (await fetch(u, { headers: HA })).json();
      if (!Array.isArray(j)) throw new Error(`awin ${c.accountId}: ${JSON.stringify(j).slice(0, 150)}`);
      for (const t of j) rows.push({ source: "awin", external_id: String(t.id), sold_at: t.transactionDate, product_name: `Venda Awin (anunciante ${t.advertiserId})`, store: String(t.advertiserId), gross_value: n(t.saleAmount?.amount), units: 1, commission: n(t.commissionAmount?.amount), status: /declin/i.test(t.commissionStatus) ? "CANCELLED" : /approv/i.test(t.commissionStatus) ? "CONFIRMED" : "PENDING", sale_type: c.accountName, synced_at: agora });
    }
    if (rows.length) await upsert("affiliate_sales", "source,external_id", rows);
    // marca que leu mesmo sem venda (o vigia olha a data da última leitura)
    await upsert("afiliado_etiquetas_diario", "fonte,tag,dia", [{ fonte: "awin", tag: "leitura", dia: dia(Date.now()), cliques: 0, vendas: rows.length, comissao: +rows.filter((r) => r.status !== "CANCELLED").reduce((a, r) => a + r.commission, 0).toFixed(2) }]);
    resumo.push(`awin: ${contas.length} contas, ${rows.length} vendas em 60 dias`);
  } catch (e) { resumo.push(`awin: ERRO ${String(e.message || e).slice(0, 160)}`); }
}

console.log(resumo.join("\n"));
