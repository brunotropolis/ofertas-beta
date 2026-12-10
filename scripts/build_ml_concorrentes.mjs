// Monta/atualiza o n8n "OFERTAS | ML dos concorrentes": de hora em hora (7h25 às 20h25) chama POST /api/cron/ml-concorrentes
// do painel (o coletor do monitoramento grava as mensagens por volta de :16). Uso: node scripts/build_ml_concorrentes.mjs [--activate]
import fs from "fs";
const env = Object.fromEntries(fs.readFileSync("D:/CLAUDE/.env.meta", "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l))
  .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^["'](.*)["']$/, "$1")]; }));
const api = async (method, p, body) => {
  const r = await fetch(`${env.N8N_BASE_URL}/api/v1${p}`, { method, headers: { "X-N8N-API-KEY": env.N8N_API_KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); if (!r.ok) throw new Error(`${method} ${p} ${r.status} ${t.slice(0, 300)}`); return t ? JSON.parse(t) : {};
};
const NAME = "OFERTAS | ML dos concorrentes";
if (!env.CRON_SECRET_OFERTAS_BETA) throw new Error("CRON_SECRET_OFERTAS_BETA faltando");
const body = { name: NAME, settings: { executionOrder: "v1", timezone: "America/Sao_Paulo" },
  nodes: [
    { parameters: { rule: { interval: [{ field: "cronExpression", expression: "25 7-20 * * *" }] } }, name: "de hora em hora", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [0, 0] },
    { parameters: { method: "POST", url: "https://ofertas-beta-painel.xktssy.easypanel.host/api/cron/ml-concorrentes", sendHeaders: true, headerParameters: { parameters: [{ name: "x-cron-secret", value: env.CRON_SECRET_OFERTAS_BETA }] }, options: { timeout: 280000 } }, name: "PUXAR ML", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [240, 0] },
  ], connections: { "de hora em hora": { main: [[{ node: "PUXAR ML", type: "main", index: 0 }]] } } };
const ex = ((await api("GET", "/workflows?limit=250")).data || []).find((w) => w.name === NAME);
let id = ex?.id;
if (id) { await api("POST", `/workflows/${id}/deactivate`).catch(() => {}); await api("PUT", `/workflows/${id}`, body); } else id = (await api("POST", "/workflows", body)).id;
if (process.argv.includes("--activate")) await api("POST", `/workflows/${id}/activate`);
console.log("workflow", id, process.argv.includes("--activate") ? "(ativo)" : "(inativo)");
