// Lê exportações do WhatsApp dos grupos (formato "[dd/mm/aaaa, hh:mm:ss] Nome: texto" ou "[m/d/aa, h:mm:ss AM] ...")
// e devolve um post por mensagem do grupo/equipe com produto, preço, cupom, link e loja. Sem telefone de membro.
import fs from "fs";
import { familiaDoTitulo } from "./categorias.mjs";
const arquivos = process.argv.slice(2);
const RE1 = /^\[(\d{2})\/(\d{2})\/(\d{4}), (\d{2}):(\d{2}):(\d{2})\] ([^:]+): ?(.*)$/;
const RE2 = /^\[(\d{1,2})\/(\d{1,2})\/(\d{2}), (\d{1,2}):(\d{2}):(\d{2})\s?([AP]M)\] ([^:]+): ?(.*)$/;
const loja = (u) => /shopee/.test(u) ? "shopee" : /amzn|amazon/.test(u) ? "amazon" : /meli\.la|mercadoli|mlb/.test(u) ? "ml" : /magazine|magalu|onelink/.test(u) ? "magalu" : /natura/.test(u) ? "natura" : /ltk|liketk/.test(u) ? "ltk" : /awin|boticario|cea\.com|lomadee/.test(u) ? "outra" : u ? "outra" : null;
const posts = [];
for (const arq of arquivos) {
  let cur = null;
  const fim = () => { if (cur) posts.push(cur); cur = null; };
  for (const linha of fs.readFileSync(arq, "utf8").replace(/\u200e|\u202a|\u202c/g, "").split(/\r?\n/)) {
    let m = linha.match(RE1), dt, autor, txt;
    if (m) { dt = `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6]}`; autor = m[7]; txt = m[8]; }
    else if ((m = linha.match(RE2))) { let h = +m[4] % 12 + (m[7] === "PM" ? 12 : 0); dt = `20${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}T${String(h).padStart(2, "0")}:${m[5]}:${m[6]}`; autor = m[8]; txt = m[9]; }
    if (dt) { fim(); cur = { dt, autor: autor.trim(), texto: txt, arquivo: arq.split(/[\/]/).slice(-2).join("/") }; }
    else if (cur) cur.texto += "\n" + linha;
  }
  fim();
}
// Autores da equipe. Celular de alguém da equipe entra por env (repo público): GARIMPEIRA_AUTOR_EXTRA="+55 41 ..."
const extra = process.env.GARIMPEIRA_AUTOR_EXTRA;
const equipe = new RegExp("As Ofertas Maternas|Ofertas Maternas|Suporte do Manual" + (extra ? "|^" + extra.replace(/[+]/g, "[+]") : ""));
const out = [];
for (const p of posts) {
  if (!equipe.test(p.autor)) continue;
  const t = p.texto; const link = (t.match(/https?:\/\/\S+/) || [])[0] || null;
  if (!link) continue;
  const linhas = t.split("\n").map((s) => s.trim()).filter(Boolean);
  // título = linha do ✅, senão a 1ª linha antes do link que não é gancho ("BAIXOOOU", "SUPER DICA", tudo maiúsculo...)
  const gancho = (l) => { const letras = l.replace(/[^A-Za-zÀ-ú]/g, ""); const maius = letras.replace(/[^A-ZÀ-Ý]/g, "").length; return letras.length < 6 || maius / letras.length > 0.6 || /^(oferta|super dica|imperd|corre|baixo|aproveit|olha|aten|menor pre|valor|esse (pre|val|kit)|t[aá] (muito )?barat|precinh|nunca vi|melhor oferta|esgota|novo cupom|cupom|ei,|entretenimento|para quem|[eé] perfeito|conforto|descont|deixa|voltou|semana do|alerta|minha primeira)/i.test(l) || (/!\s*$|🤩|❣/.test(l) && l.split(" ").length < 9); };
  const limpa = (l) => l.replace(/[*_~]/g, "").replace(/^[^A-Za-zÀ-ú0-9]+/, "").trim();
  const ateLink = linhas.findIndex((l) => /https?:/.test(l));
  const cands = (ateLink >= 0 ? linhas.slice(0, ateLink) : linhas).map(limpa).filter((l) => l.length > 8 && !/R\$|cupom|link|frete|custa|^de |^por /i.test(l));
  const marcado = (t.match(/✅\uFE0F?\s*\*?([^*\n]{6,})\*?/) || [])[1];
  const tit = limpa(marcado || "") || cands.find((l) => !gancho(l)) || cands[0] || "";
  const preco = (t.match(/Por:?\s*\*?\s*R\$\s*([\d.]+,\d{2})/i) || t.match(/R\$\s*([\d.]+,\d{2})/) || [])[1];
  const de = (t.match(/(?:Custa|de)\s*~?R\$\s*([\d.]+,\d{2})/i) || [])[1];
  const cupom = (t.match(/cupom:?\s*\*?([A-Z0-9]{4,})\*?/i) || [])[1] || null;
  const ehCupom = /^\W*(🔵|🟠|🟡)?\s*CUPO(M|NS)\b/i.test(linhas[0] || "") || /ative o cupom|resgate/i.test(t) && !preco;
  const num = (s) => s ? +s.replace(/\./g, "").replace(",", ".") : null;
  out.push({ dt: p.dt, titulo: tit.replace(/[🔥✅️]/g, "").trim().slice(0, 160), preco: num(preco), preco_de: num(de), cupom, tipo: ehCupom ? "cupom" : "produto", loja: loja(link), link, familia: ehCupom ? "Cupom" : familiaDoTitulo(tit), gancho: (linhas[0] || "").slice(0, 60) });
}
const vistos = new Set(); const unicos = out.filter((p) => { const k = p.dt.slice(0, 16) + p.link; if (vistos.has(k)) return false; vistos.add(k); return true; });
unicos.sort((a, b) => a.dt < b.dt ? -1 : 1);
fs.mkdirSync(new URL("./.saida/", import.meta.url), { recursive: true });
fs.writeFileSync(new URL("./.saida/posts_equipe.json", import.meta.url), JSON.stringify(unicos));
const porMes = {}; for (const p of unicos) { const k = p.dt.slice(0, 7); porMes[k] = (porMes[k] || 0) + 1; }
console.log("posts", unicos.length, porMes);
const fam = {}; for (const p of unicos) fam[p.familia] = (fam[p.familia] || 0) + 1; console.log(Object.entries(fam).sort((a, b) => b[1] - a[1]).slice(0, 40));
const lj = {}; for (const p of unicos) lj[p.loja] = (lj[p.loja] || 0) + 1; console.log(lj);
