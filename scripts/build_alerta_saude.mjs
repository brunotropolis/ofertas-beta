// Monta/atualiza o workflow n8n "OFERTAS | Alerta Saúde" — a cada 5 min, chama POST /api/cron/saude do painel
// e manda WhatsApp pro Bruno (via WHAPI, número 1658 — independente dos números que disparam) quando:
//   • um número de disparo fica VERMELHO (desconectado/fora do ar) — e quando volta;
//   • uma plataforma (coletor Amazon/Shopee/ML) fica VERMELHA — e quando volta;
//   • o disparo para (nenhum post há 1h dentro da janela) — e quando volta.
// Só avisa na MUDANÇA de estado (guarda o último estado no static data do workflow) — sem spam.
// rate-overlimit não passa por aqui: o próprio dispatcher já avisa na hora.
// Uso: node scripts/build_alerta_saude.mjs [--activate]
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

const NAME = "OFERTAS | Alerta Saúde";
const tick = await api("GET", "/workflows/vFkjMhuwYIe4ZnON");
let cronSecret = null;
for (const n of tick.nodes) for (const h of n.parameters?.headerParameters?.parameters || []) if (/secret/i.test(h.name)) cronSecret = h.value;
if (!cronSecret) throw new Error("CRON_SECRET não achado no Tick");
if (!env.WHAPI_TOKEN) throw new Error("WHAPI_TOKEN faltando no cofre");

const jsCode = `// GERADO por ofertas-beta/scripts/build_alerta_saude.mjs — editar lá e rodar o build.
const h = this.helpers;
const st = $getWorkflowStaticData('global');
st.estado = st.estado || {};
const r = await h.httpRequest({ url: 'https://ofertas-beta-painel.xktssy.easypanel.host/api/cron/saude', method: 'POST',
  headers: { 'x-cron-secret': ${JSON.stringify(cronSecret)} }, json: true, returnFullResponse: true, ignoreHttpStatusErrors: true, timeout: 90000 });

const linhas = [];
const muda = (chave, vermelho, txtCaiu, txtVoltou) => {
  const antes = st.estado[chave];
  if (vermelho && antes !== 'vermelho') linhas.push('🔴 ' + txtCaiu);
  if (!vermelho && antes === 'vermelho') linhas.push('🟢 ' + txtVoltou);
  st.estado[chave] = vermelho ? 'vermelho' : 'ok';
};

// 07/Nov: campanha só avisa se ficar vermelha em 2 checagens seguidas (10 min). Antes dava alarme falso:
// o vigia pegava o post no segundo em que começava a sair (status "enviando" sem nenhum envio registrado ainda)
// e 5 min depois mandava "voltou a postar". Estados: ok > suspeito (1ª vez vermelha, sem aviso) > vermelho (avisa).
const mudaConfirmado = (chave, vermelho, txtCaiu, txtVoltou) => {
  const antes = st.estado[chave];
  if (vermelho) {
    if (antes === 'suspeito') { linhas.push('🔴 ' + txtCaiu); st.estado[chave] = 'vermelho'; }
    else if (antes !== 'vermelho') st.estado[chave] = 'suspeito';
  } else {
    if (antes === 'vermelho') linhas.push('🟢 ' + txtVoltou);
    st.estado[chave] = 'ok';
  }
};

if (r.statusCode >= 300) {
  muda('painel', true, 'Painel do Ofertas não respondeu (' + r.statusCode + ') — disparos podem estar parados', 'Painel do Ofertas voltou a responder');
} else {
  muda('painel', false, '', 'Painel do Ofertas voltou a responder');
  // 11/11: Brunotropolis parado de propósito (Bruno, 10/Nov) — não avisa nada dele nesse dia
  const brt = new Date(Date.now() - 3 * 3600000);
  const dia1111 = brt.getUTCMonth() === 10 && brt.getUTCDate() === 11;
  const scores = {};
  for (const p of r.body.perfis || []) {
    if (dia1111 && /BRUNOTROPOLIS/i.test(p.perfil || '')) continue;
    for (const n of p.numeros || []) {
      const fim = (n.numero || '').slice(-4) || n.tag;
      // 11/Nov: "Servidor fora do ar" era o vigia sem resposta em 6 s no meio de um envio (os envios seguiam
      // sem erro) → só avisa se repetir em 2 checagens seguidas (10 min). Sessão desconectada de verdade avisa na hora.
      (n.motivo === 'Servidor fora do ar' ? mudaConfirmado : muda)('num:' + n.url, n.luz === 'vermelho', 'Número final ' + fim + ' (' + p.perfil + ') caiu: ' + n.motivo, 'Número final ' + fim + ' (' + p.perfil + ') voltou e está conectado');
      // 26/11 (/chips): o mesmo número aparece em mais de um perfil com score diferente (80 num, 50 noutro) e o aviso
      // ficava trocando "caiu/voltou" a cada 5 min. Agora junta por número (pior score) e decide uma vez só, no fim.
      if (n.score != null && n.luz !== 'vermelho') {
        const a = scores[n.url];
        if (!a || n.score < a.score) scores[n.url] = { score: n.score, fim, motivos: n.score_motivos || [] };
      }
    }
    for (const x of p.plataformas || []) {
      muda('plat:' + p.perfil + ':' + x.plataforma, x.luz === 'vermelho', x.nome + ' (' + p.perfil + '): ' + x.motivo, x.nome + ' (' + p.perfil + ') voltou a trazer ofertas');
    }
    if (p.links) muda('links:' + p.perfil, p.links.luz === 'vermelho', 'Links (' + p.perfil + '): ' + p.links.motivo + ' (abrir /projeto ofertas-beta: renovar login da Amazon)', 'Links (' + p.perfil + '): Amazon voltou a sair com amzn.to');
    // por campanha (20/Out): o agregado escondia a Maternas parada enquanto Fraldas/Cupons postavam
    for (const c of p.campanhas || []) {
      mudaConfirmado('camp:' + c.id, c.luz === 'vermelho', c.nome + ': ' + c.motivo, c.nome + ': voltou a postar');
    }
  }
  // 10/12 (Bruno: "toda hora recebo variação de score, muda rápido demais"): a nota passeava em volta de 60 (59, 60, 59) e
  // cada virada era uma mensagem. Agora: só avisa nota ABAIXO DE 50 há 1h seguida, das 8h às 21h, no máximo 1x por dia por
  // número, e não manda mais "voltou". Queda de verdade (desconectou) segue no aviso 'num:' acima.
  st.nota = st.nota || {};
  const hNota = brt.getUTCHours();
  for (const [url, s] of Object.entries(scores)) {
    delete st.estado['score:' + url];
    const a = st.nota[url] || { desde: 0, aviso: 0 };
    if (s.score >= 50) a.desde = 0;
    else {
      a.desde = a.desde || Date.now();
      if (Date.now() - a.desde >= 3600000 && hNota >= 8 && hNota < 21 && Date.now() - a.aviso > 24 * 3600000) {
        linhas.push('🟡 Número final ' + s.fim + ': nota ' + s.score + ' há mais de 1h (' + s.motivos.join(', ') + ')');
        a.aviso = Date.now();
      }
    }
    st.nota[url] = a;
  }
}

// 10/12 (Bruno: "alerta de quem deslogou"): login caído vai em mensagem própria e REPETE a cada 3h (8h às 21h) até voltar.
// Só avisa em 2 checagens seguidas ruins.
st.login = st.login || {};
const hB = new Date(Date.now() - 3 * 3600000).getUTCHours();
const caidos = [], voltaram = [];
for (const l of (r.statusCode < 300 && r.body.logins) || []) {
  const a = st.login[l.id] || { ruim: 0, aviso: 0 };
  if (l.caiu) {
    a.ruim++;
    if (a.ruim >= 2 && hB >= 8 && hB < 21 && Date.now() - a.aviso > 3 * 3600000) { caidos.push(l); a.aviso = Date.now(); a.desde = a.desde || Date.now(); }
  } else {
    if (a.aviso) voltaram.push(l);
    a.ruim = 0; a.aviso = 0; a.desde = 0;
  }
  st.login[l.id] = a;
}
let loginEnviado = null;
if (caidos.length || voltaram.length) {
  const txt = caidos.map((l) => { const d = Math.round((Date.now() - st.login[l.id].desde) / 3600000); return '🔑🔴 *' + l.nome + ' parou*\\n' + l.motivo + (d ? '\\nParado há ' + d + 'h' : '') + '\\n*O que fazer:* ' + l.fazer; })
    .concat(voltaram.map((l) => '🟢 ' + l.nome + ' voltou')).join('\\n\\n') + (caidos.length ? '\\n\\nRepito a cada 3 horas até voltar.' : '');
  const w = await h.httpRequest({ url: 'https://gate.whapi.cloud/messages/text', method: 'POST',
    headers: { Authorization: 'Bearer ' + ${JSON.stringify(env.WHAPI_TOKEN)}, 'content-type': 'application/json' },
    body: { to: '554184302127', body: txt }, json: true, returnFullResponse: true, ignoreHttpStatusErrors: true, timeout: 30000 });
  loginEnviado = w.statusCode;
  if (w.statusCode >= 300) for (const l of caidos) st.login[l.id].aviso = 0; // não saiu: tenta de novo na próxima
}

let enviado = null;
if (linhas.length) {
  const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
  const body = '⚠️ *Alerta Ofertas* (' + hora + ')\\n\\n' + linhas.join('\\n') + '\\n\\nPainel: app.buscadorgeek.com.br/campanhas';
  const w = await h.httpRequest({ url: 'https://gate.whapi.cloud/messages/text', method: 'POST',
    headers: { Authorization: 'Bearer ' + ${JSON.stringify(env.WHAPI_TOKEN)}, 'content-type': 'application/json' },
    body: { to: '554184302127', body }, json: true, returnFullResponse: true, ignoreHttpStatusErrors: true, timeout: 30000 });
  enviado = w.statusCode;
}
return [{ json: { alertas: linhas, enviado, logins: (r.body && r.body.logins) || null, loginEnviado, estado: st.estado } }];
`;

const nodes = [
  { parameters: { rule: { interval: [{ field: "cronExpression", expression: "*/5 * * * *" }] } }, name: "a cada 5 min", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [0, 0] },
  { parameters: { jsCode }, name: "CHECAR + AVISAR", type: "n8n-nodes-base.code", typeVersion: 2, position: [240, 0] },
];
const connections = { "a cada 5 min": { main: [[{ node: "CHECAR + AVISAR", type: "main", index: 0 }]] } };
if (process.env.PRINT_CODE) { fs.writeFileSync(process.env.PRINT_CODE, jsCode); process.exit(0); }
const body = { name: NAME, nodes, connections, settings: { executionOrder: "v1", timezone: "America/Sao_Paulo" } };

const list = await api("GET", "/workflows?limit=250");
const existing = (list.data || []).find((w) => w.name === NAME);
let id;
if (existing) { id = existing.id; await api("POST", `/workflows/${id}/deactivate`).catch(() => {}); await api("PUT", `/workflows/${id}`, body); }
else id = (await api("POST", "/workflows", body)).id;
if (process.argv.includes("--activate")) await api("POST", `/workflows/${id}/activate`);
console.log("workflow", id, existing ? "atualizado" : "criado", process.argv.includes("--activate") ? "(ativo)" : "(inativo)");
