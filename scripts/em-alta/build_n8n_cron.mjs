// n8n "OFERTAS | Em alta (servidor)": 1x por dia chama POST /api/cron/em-alta (Shopee + cruzamento + oferta pronta),
// direto no host do EasyPanel (o proxy da Cloudflare corta em 100 s). O coletor do PC (7h10) também chama no fim;
// este garante a Shopee mesmo com o PC desligado. Uso: node build_n8n_cron.mjs [--activate]
import fs from "node:fs";
import crypto from "node:crypto";
const E = Object.fromEntries(fs.readFileSync("D:/CLAUDE/.env.meta", "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^"|"$/g, "").replace(/\s+#.*$/, "")]));
const SEC = crypto.createHmac("sha256", E.SUPABASE_SERVICE_ROLE_OFERTAS_BETA).update("em-alta-v1").digest("hex");
const BASE = E.N8N_BASE_URL.replace(/\/$/, ""), KEY = E.N8N_API_KEY;
const NOME = "OFERTAS | Em alta (servidor)";
const wf = {
  name: NOME,
  settings: { executionOrder: "v1", timezone: "America/Sao_Paulo" },
  nodes: [
    { id: "a1", name: "TODO DIA 8H", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [0, 0],
      parameters: { rule: { interval: [{ field: "cronExpression", expression: "0 8 * * *" }] } } },
    { id: "a2", name: "CRON EM ALTA", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [260, 0],
      parameters: { method: "POST", url: "https://ofertas-beta-painel.xktssy.easypanel.host/api/cron/em-alta",
        sendHeaders: true, headerParameters: { parameters: [{ name: "x-em-alta-secret", value: SEC }] },
        sendBody: true, specifyBody: "json", jsonBody: "{}", options: { timeout: 290000 } } },
  ],
  connections: { "TODO DIA 8H": { main: [[{ node: "CRON EM ALTA", type: "main", index: 0 }]] } },
};
const h = { "X-N8N-API-KEY": KEY, "content-type": "application/json" };
const lista = await (await fetch(`${BASE}/api/v1/workflows?limit=250`, { headers: h })).json();
let id = (lista.data || []).find((w) => w.name === NOME)?.id;
if (id) {
  await fetch(`${BASE}/api/v1/workflows/${id}/deactivate`, { method: "POST", headers: h });
  const r = await fetch(`${BASE}/api/v1/workflows/${id}`, { method: "PUT", headers: h, body: JSON.stringify(wf) });
  console.log("PUT", r.status);
} else {
  const r = await fetch(`${BASE}/api/v1/workflows`, { method: "POST", headers: h, body: JSON.stringify(wf) });
  const j = await r.json(); id = j.id; console.log("POST", r.status, id || JSON.stringify(j).slice(0, 200));
}
if (process.argv.includes("--activate") && id) console.log("activate", (await fetch(`${BASE}/api/v1/workflows/${id}/activate`, { method: "POST", headers: h })).status, id);
