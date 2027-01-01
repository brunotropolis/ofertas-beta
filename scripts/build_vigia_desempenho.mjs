// Monta/atualiza o workflow n8n "OFERTAS | Vigia Desempenho" — todo dia 8h40 BRT (depois dos robôs de venda
// do ML 8h e da Shopee 8h15), chama POST /api/cron/desempenho do painel e manda pra Central de Avisos (resumo das 12h do Bruno)
// SÓ quando vier alerta: loja postando abaixo de metade da cota, erro de envio, leitura de venda atrasada,
// venda abaixo de metade do normal do dia da semana. Sem alerta = silêncio.
// 01/Dez (Bruno: "como criar alertas de desempenho diários pra saber que não está sendo postado, ex. Shopee").
// Uso: node scripts/build_vigia_desempenho.mjs [--activate]   (CRON_TESTE="m h * * *" pra testar numa hora)
import fs from "fs";

const env = Object.fromEntries(
  fs.readFileSync("D:/CLAUDE/.env.meta", "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1")]; })
);
const N8N = env.N8N_BASE_URL, KEY = env.N8N_API_KEY;
const api = async (method, p, body) => {
  const r = await fetch(`${N8N}/api/v1${p}`, { method, headers: { "X-N8N-API-KEY": KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${p} ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : {};
};

const NAME = "OFERTAS | Vigia Desempenho";
const SECRET = env.CRON_SECRET_OFERTAS_BETA;
if (!SECRET) throw new Error("CRON_SECRET_OFERTAS_BETA faltando no cofre");
if (!env.AVISOS_SECRET) throw new Error("AVISOS_SECRET faltando no cofre");

const jsCode = `// GERADO por ofertas-beta/scripts/build_vigia_desempenho.mjs — editar lá e rodar o build.
const h = this.helpers;
const r = await h.httpRequest({ url: 'https://ofertas-beta-painel.xktssy.easypanel.host/api/cron/desempenho', method: 'POST',
  headers: { 'x-cron-secret': ${JSON.stringify(SECRET)} }, json: true, returnFullResponse: true, ignoreHttpStatusErrors: true, timeout: 120000 });
let linhas = [];
if (r.statusCode >= 300) linhas = ['O vigia não conseguiu ler o painel (' + r.statusCode + ').'];
else linhas = (r.body && r.body.alertas) || [];
let enviado = null;
if (linhas.length) {
  // 10/12: vai pra Central de Avisos (celnuvem/avisos), no resumo das 12h. Chave com o dia: um aviso por dia.
  const dia = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const texto = '📉 Vigia das Ofertas Maternas:\\n' + linhas.map((l) => '• ' + l).join('\\n') + '\\nDetalhe: chamar a Garimpeira.';
  const w = await h.httpRequest({ url: 'https://avisos.brunotropolis.com.br/avisar', method: 'POST',
    headers: { 'x-avisos-secret': ${JSON.stringify(env.AVISOS_SECRET)}, 'content-type': 'application/json' },
    body: { origem: 'Ofertas', chave: 'desempenho:' + dia, nivel: 'resumo', texto }, json: true, returnFullResponse: true, ignoreHttpStatusErrors: true, timeout: 30000 });
  enviado = w.statusCode;
}
// 16/12 (Bruno): leitura de venda atrasada e link errado saem na hora (urgente), um aviso por dia.
const urg = (r.statusCode < 300 && r.body && r.body.urgentes) || [];
let urgente = null;
if (urg.length) {
  const dia = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const u = await h.httpRequest({ url: 'https://avisos.brunotropolis.com.br/avisar', method: 'POST',
    headers: { 'x-avisos-secret': ${JSON.stringify(env.AVISOS_SECRET)}, 'content-type': 'application/json' },
    body: { origem: 'Ofertas', chave: 'desempenho-urgente:' + dia, nivel: 'urgente', texto: '🚨 Ofertas Maternas:\\n' + urg.map((l) => '• ' + l).join('\\n') }, json: true, returnFullResponse: true, ignoreHttpStatusErrors: true, timeout: 30000 });
  urgente = u.statusCode;
}
return [{ json: { alertas: linhas, enviado, urgentes: urg, urgente, resumo: r.body } }];
`;

const nodes = [
  { parameters: { rule: { interval: [{ field: "cronExpression", expression: process.env.CRON_TESTE || "40 8 * * *" }] } }, name: "8h40", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [0, 0] },
  { parameters: { jsCode }, name: "CHECAR + AVISAR", type: "n8n-nodes-base.code", typeVersion: 2, position: [240, 0] },
];
const connections = { "8h40": { main: [[{ node: "CHECAR + AVISAR", type: "main", index: 0 }]] } };
const body = { name: NAME, nodes, connections, settings: { executionOrder: "v1", timezone: "America/Sao_Paulo" } };

const list = await api("GET", "/workflows?limit=250");
const existing = (list.data || []).find((w) => w.name === NAME);
let id;
if (existing) { id = existing.id; await api("POST", `/workflows/${id}/deactivate`).catch(() => {}); await api("PUT", `/workflows/${id}`, body); }
else id = (await api("POST", "/workflows", body)).id;
if (process.argv.includes("--activate")) await api("POST", `/workflows/${id}/activate`);
console.log("workflow", id, existing ? "atualizado" : "criado", process.argv.includes("--activate") ? "(ativo)" : "(inativo)");
