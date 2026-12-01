// Google Trends (01/12) — fonte "o que as pessoas estão buscando" da aba Em alta.
// ISOLADO de propósito: quando a API oficial (alpha, pedida 01/12 no projeto GCP motor-conteudo-mrn) for aprovada,
// troca só este arquivo, mantendo a mesma saída (lista de { lista, termo, variacao, posicao }).
// Hoje lê os mesmos endpoints internos que a tela do trends.google.com usa (explore > widgetdata/relatedsearches),
// do PC (IP de casa; datacenter toma 429 muito mais). Ritmo lento + espera longa quando o Google pede calma (429).
//   subindo = buscas relacionadas "em ascensão" dos últimos 30 dias (por palavra-semente + categoria)
//   agora   = buscas relacionadas "em ascensão" dos últimos 7 dias (o que está estourando agora)
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const BASE = "https://trends.google.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cookie = "";

async function get(url) {
  const r = await fetch(url, { headers: { "user-agent": UA, "accept-language": "pt-BR,pt;q=0.9", cookie } });
  const sc = r.headers.getSetCookie?.() || [];
  if (sc.length) {
    const m = Object.fromEntries(cookie.split("; ").filter(Boolean).map((x) => [x.split("=")[0], x]));
    sc.forEach((c) => { const p = c.split(";")[0]; m[p.split("=")[0]] = p; });
    cookie = Object.values(m).join("; ");
  }
  return { status: r.status, text: await r.text() };
}

// tenta de novo com espera crescente quando o Google responde 429
async function getCalmo(url, log) {
  for (const espera of [0, 20000, 45000, 90000]) {
    if (espera) { log?.(`  google 429, esperando ${espera / 1000}s`); await sleep(espera); }
    const r = await get(url);
    if (r.status !== 429) return r;
  }
  return { status: 429, text: "" };
}

const json = (t) => JSON.parse(t.slice(t.indexOf("{")));

async function relacionadas(keyword, cat, time, log) {
  const req = { comparisonItem: [{ keyword, geo: "BR", time }], category: cat, property: "" };
  const e = await getCalmo(`${BASE}/trends/api/explore?hl=pt-BR&tz=180&req=${encodeURIComponent(JSON.stringify(req))}`, log);
  if (e.status !== 200) throw new Error(`explore ${e.status}`);
  const w = json(e.text).widgets.find((x) => x.id === "RELATED_QUERIES");
  if (!w) return [];
  await sleep(2500);
  const d = await getCalmo(`${BASE}/trends/api/widgetdata/relatedsearches?hl=pt-BR&tz=180&req=${encodeURIComponent(JSON.stringify(w.request))}&token=${w.token}`, log);
  if (d.status !== 200) throw new Error(`widget ${d.status}`);
  const rk = json(d.text).default?.rankedList?.[1]?.rankedKeyword || [];
  return rk.map((k) => ({ termo: k.query, valor: k.value, variacao: k.formattedValue }));
}

/** seg = segmentos.json[perfil] → itens prontos pro /api/em-alta/ingest (fonte google) */
export async function coletarGoogle(seg, log = console.log) {
  if (!cookie) { await get(`${BASE}/trends/?geo=BR`); await get(`${BASE}/trends/explore?geo=BR&hl=pt-BR`); }
  const out = { subindo: new Map(), agora: new Map() };
  const erros = [];
  for (const [lista, time] of [["agora", "now 7-d"], ["subindo", "today 1-m"]]) {
    for (const seed of seg.google.seeds) {
      try {
        // semente sem categoria: a categoria corta demais quando junta com palavra ("bebê" + 1374 vinha vazio)
        for (const k of await relacionadas(seed, 0, time, log)) {
          const chave = k.termo.toLowerCase().trim();
          const v = k.variacao === "Aumento repentino" ? 5000 : Number(k.valor) || 0;
          const atual = out[lista].get(chave);
          if (!atual || atual.v < v) out[lista].set(chave, { termo: k.termo, variacao: k.variacao, v, semente: seed });
        }
      } catch (e) { erros.push(`${seed}/${lista}: ${e.message}`); }
      await sleep(4000 + Math.random() * 3000);
    }
  }
  const itens = [];
  for (const lista of ["agora", "subindo"]) {
    [...out[lista].values()].sort((a, b) => b.v - a.v).slice(0, 40).forEach((x, i) =>
      itens.push({ lista, tipo: "termo", chave: x.termo.toLowerCase(), posicao: i + 1, termo: x.termo, variacao: x.variacao, extra: { semente: x.semente, valor: x.v } }));
  }
  return { itens, erros };
}
