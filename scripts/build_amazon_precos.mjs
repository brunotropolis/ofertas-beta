// Monta/atualiza o workflow n8n "OFERTAS MATERNAS | Amazon Precos" (21/12): 5x por dia lê na Creators API o preço
// comum e o de recorrência (offersV2.listings.type = SUBSCRIBE_AND_SAVE) dos ASINs de amazon_vigia e grava em
// amazon_precos. SÓ GUARDA: não cria oferta nem posta. Desfazer: desativar o workflow + migration .undo.sql.
// Uso: node scripts/build_amazon_precos.mjs [--activate]
import fs from "fs";
const env = Object.fromEntries(fs.readFileSync("D:/CLAUDE/.env.meta", "utf8").split(/\r?\n/).filter((l) => /^[A-Z0-9_]+=/.test(l))
  .map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1")]; }));
const api = async (method, p, body) => {
  const r = await fetch(`${env.N8N_BASE_URL}/api/v1${p}`, { method, headers: { "X-N8N-API-KEY": env.N8N_API_KEY, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${p} ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : {};
};
const NAME = "OFERTAS MATERNAS | Amazon Precos";
const REST = env.SUPABASE_URL_OFERTAS_BETA + "/rest/v1/";
const credentials = { httpHeaderAuth: { id: "oQmJEeSBPZv4UlkE", name: "Supabase Fraldas (service_role Authorization)" } };
const auth = { authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth" };
const apikey = { name: "apikey", value: env.SUPABASE_ANON_KEY_OFERTAS_BETA };

const jsCode = `// GERADO por ofertas-beta/scripts/build_amazon_precos.mjs — editar lá e rodar o build.
const h = this.helpers;
const asins = $input.all().map((i) => i.json.asin).filter(Boolean);
if (!asins.length) throw new Error('amazon_vigia vazia');
const tok = await h.httpRequest({ url: 'https://api.amazon.com/auth/o2/token', method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ grant_type: 'client_credentials', client_id: $env.AMAZON_ACCESS_KEY, client_secret: $env.AMAZON_SECRET_KEY, scope: 'creatorsapi::default' }), json: false });
const access = (typeof tok === 'string' ? JSON.parse(tok) : tok).access_token;
const lido_em = new Date().toISOString(), linhas = []; let lotes_com_erro = 0;
const din = (l) => (l && l.price && l.price.money ? l.price.money.amount : null);
for (let i = 0; i < asins.length; i += 10) {
  let j = null;
  for (let t = 0; t < 2 && !(j && j.itemsResult); t++) {
    if (t) await new Promise((r) => setTimeout(r, 2500));
    try {
      const r = await h.httpRequest({ url: 'https://creatorsapi.amazon/catalog/v1/getItems', method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + access, 'x-marketplace': 'www.amazon.com.br' },
        body: JSON.stringify({ itemIds: asins.slice(i, i + 10), partnerTag: $env.AMAZON_PARTNER_TAG || 'manualdorec0c-20', marketplace: 'www.amazon.com.br',
          resources: ['offersV2.listings.price', 'offersV2.listings.type', 'offersV2.listings.availability', 'offersV2.listings.merchantInfo', 'offersV2.listings.dealDetails'] }),
        json: false, ignoreHttpStatusErrors: true });
      j = typeof r === 'string' ? JSON.parse(r || '{}') : r;
    } catch (e) { j = null; }
  }
  if (!(j && j.itemsResult)) lotes_com_erro++;
  for (const it of (j && j.itemsResult && j.itemsResult.items) || []) {
    const L = (it.offersV2 && it.offersV2.listings) || [];
    const n = L.find((l) => l.type !== 'SUBSCRIBE_AND_SAVE') || null, s = L.find((l) => l.type === 'SUBSCRIBE_AND_SAVE') || null;
    const b = n || s;
    linhas.push({ asin: it.asin, lido_em, em_estoque: !!(b && din(b) && !(b.availability && b.availability.type === 'OUT_OF_STOCK')), comum: din(n), recorrencia: din(s),
      de: n && n.price && n.price.savingBasis && n.price.savingBasis.money ? n.price.savingBasis.money.amount : null,
      recorrencia_unidade: s && s.price && s.price.pricePerUnit && /unidade/i.test(s.price.pricePerUnit.displayAmount || '') ? s.price.pricePerUnit.amount : null,
      vendedor: b && b.merchantInfo ? b.merchantInfo.name || null : null, oferta_fim: n && n.dealDetails ? n.dealDetails.endTime || null : null });
  }
  await new Promise((r) => setTimeout(r, 1100)); // ~1 req/s
}
if (!linhas.length) throw new Error('nenhum preço lido, lotes com erro: ' + lotes_com_erro);
return [{ json: { linhas, lidos: linhas.length, pedidos: asins.length, lotes_com_erro } }];
`;
const nodes = [
  // minuto 17: longe do Refresh (:00/:30) e do Auto (a cada 10 min), que usam a mesma cota
  { parameters: { rule: { interval: [{ field: "cronExpression", expression: "17 7,10,13,17,20 * * *" }] } }, name: "5x por dia", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [0, 0] },
  { parameters: { url: REST + "amazon_vigia?select=asin&ativo=eq.true&order=asin&limit=1000", ...auth, sendHeaders: true, headerParameters: { parameters: [apikey] }, options: {} }, credentials, name: "LISTA", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [220, 0] },
  { parameters: { jsCode }, name: "LER PRECOS", type: "n8n-nodes-base.code", typeVersion: 2, position: [440, 0] },
  { parameters: { method: "POST", url: REST + "amazon_precos", ...auth, sendHeaders: true, headerParameters: { parameters: [apikey, { name: "Prefer", value: "return=minimal" }] }, sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify($json.linhas) }}", options: {} }, credentials, name: "GUARDAR", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [660, 0] },
];
const liga = (n) => ({ main: [[{ node: n, type: "main", index: 0 }]] });
const connections = { "5x por dia": liga("LISTA"), LISTA: liga("LER PRECOS"), "LER PRECOS": liga("GUARDAR") };
if (process.argv.includes("--agora")) nodes[0].parameters.rule.interval[0].expression = process.argv[process.argv.indexOf("--agora") + 1];
const body = { name: NAME, nodes, connections, settings: { executionOrder: "v1", timezone: "America/Sao_Paulo" } };
const existing = ((await api("GET", "/workflows?limit=250")).data || []).find((w) => w.name === NAME);
let id;
if (existing) { id = existing.id; await api("POST", `/workflows/${id}/deactivate`).catch(() => {}); await api("PUT", `/workflows/${id}`, body); }
else id = (await api("POST", "/workflows", body)).id;
if (process.argv.includes("--activate")) await api("POST", `/workflows/${id}/activate`);
console.log("workflow", id, existing ? "atualizado" : "criado", process.argv.includes("--activate") ? "(ativo)" : "(inativo)", nodes[0].parameters.rule.interval[0].expression);
