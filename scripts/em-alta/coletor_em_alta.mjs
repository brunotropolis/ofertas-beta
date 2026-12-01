// Coletor da aba "Em alta" (01/12) — roda no PC (tarefa agendada, 1x por dia) porque as fontes abaixo
// barram robô de servidor:
//   - Amazon "Mais vendidos" e "Em alta" (Movers & Shakers): sem API; a página só mostra a lista pra navegador de verdade
//     (curl recebe a grade vazia). Lê no Chrome real dedicado (porta 9228, perfil próprio, janela fora da tela).
//   - Mercado Livre "Mais vendidos" por categoria: a página manda robô pra account-verification; Chrome real passa.
//     O link de afiliado sai do createLink dentro da página (receita reference_ml_scraping_connect), com a etiqueta do perfil.
//   - Google Trends: scripts/em-alta/google-trends.mjs (isolado, troca pela API oficial quando aprovar).
// Shopee e a API de tendências do ML rodam no servidor (/api/cron/em-alta). No fim este script chama esse cron, que
// cruza tudo (termo que sobe no Google e existe como produto ganha "subindo no Google") e acha a oferta pronta de cada termo.
// Uso: node coletor_em_alta.mjs [ofertas-maternas ...] [--so=google,amazon,ml] [--visivel] [--dry]
import fs from "node:fs";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { coletarGoogle } from "./google-trends.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("D:/CLAUDE/fraldas-comparador/node_modules/puppeteer-core");
const E = Object.fromEntries(fs.readFileSync("D:/CLAUDE/.env.meta", "utf8").split(/\r?\n/).map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^"|"$/g, "").replace(/\s+#.*$/, "")]));
const SEGS = JSON.parse(fs.readFileSync(new URL("../../src/lib/em-alta/segmentos.json", import.meta.url), "utf8"));
const APP = process.env.EM_ALTA_APP || "https://app.buscadorgeek.com.br";
// segredo da aba = HMAC da chave de serviço (igual a src/lib/em-alta/auth.ts)
const SEC = crypto.createHmac("sha256", E.SUPABASE_SERVICE_ROLE_OFERTAS_BETA).update("em-alta-v1").digest("hex");
const DRY = process.argv.includes("--dry");
const VISIVEL = process.argv.includes("--visivel");
const SO = (process.argv.find((a) => a.startsWith("--so=")) || "--so=google,amazon,ml").slice(5).split(",");
const PERFIS = process.argv.slice(2).filter((a) => SEGS[a]);
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const PROFILE = "D:/CLAUDE/ofertas-beta/scripts/em-alta/.chrome-profile";
const PORT = 9228;
const TAG_AMZ = "manualdorec0c-20";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);
const log = (...a) => console.log(new Date().toLocaleTimeString("pt-BR"), ...a);

async function enviar(perfil, fonte, lista, itens, erro) {
  if (DRY) { log("DRY", perfil, fonte, lista, itens.length, erro || ""); itens.slice(0, 5).forEach((i) => console.log("   ", i.posicao, (i.termo || i.titulo || "").slice(0, 60), i.preco ?? "", i.variacao ?? "", i.afiliado_url ?? "")); return; }
  const r = await fetch(`${APP}/api/em-alta/ingest`, { method: "POST", headers: { "content-type": "application/json", "x-em-alta-secret": SEC },
    body: JSON.stringify({ perfil, fonte, lista, itens, erro: erro || null }) });
  log("ingest", perfil, fonte, lista, itens.length, r.status, (await r.text()).slice(0, 120));
}

// ---------- Chrome real ----------
async function abrirChrome() {
  let child = null;
  try { await fetch(`http://127.0.0.1:${PORT}/json/version`); } catch {
    const args = [`--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`, "--no-first-run", "--no-default-browser-check", "--window-size=1300,950",
      "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
    if (!VISIVEL) args.push("--window-position=-2400,-2400");
    args.push("about:blank");
    child = spawn(CHROME, args, { detached: false, stdio: "ignore" });
    const t0 = Date.now();
    while (true) { try { await fetch(`http://127.0.0.1:${PORT}/json/version`); break; } catch { if (Date.now() - t0 > 25000) throw new Error("Chrome não abriu"); await sleep(500); } }
  }
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${PORT}`, defaultViewport: null, protocolTimeout: 180000 });
  const page = (await browser.pages())[0] || await browser.newPage();
  await page.setViewport({ width: 1300, height: 950 });
  const cookies = (E.ML_COOKIE_MATERNA || "").split(";").map((s) => s.trim()).filter(Boolean).map((p) => { const i = p.indexOf("="); return { name: p.slice(0, i), value: p.slice(i + 1), domain: ".mercadolivre.com.br", path: "/" }; });
  if (cookies.length) await page.setCookie(...cookies);
  return { page, fechar: async () => { try { await browser.close(); } catch {} try { child?.kill(); } catch {} } };
}
async function ir(page, url) {
  try { await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 }); } catch (e) { if (!/timeout/i.test(e.message)) throw e; }
  await sleep(rnd(2500, 4000));
  for (let i = 0; i < 4; i++) { await page.evaluate((y) => window.scrollTo(0, y), 1200 * (i + 1)).catch(() => {}); await sleep(700); }
}

// ---------- Amazon ----------
async function amazonLista(page, cat, lista) {
  // "em_alta" = Novidades mais vendidas (new-releases): em 01/12 a Amazon BR mostra "não há nenhum disponível" em
  // Movers & Shakers e Mais desejados em todas as categorias; se voltarem, trocar aqui.
  const url = `https://www.amazon.com.br/gp/${lista === "em_alta" ? "new-releases" : "bestsellers"}/${cat}/`;
  for (let t = 0; t < 2; t++) {
    await ir(page, url);
    if (!/digite os caracteres|validateCaptcha/i.test(await page.content())) break;
    if (t) throw new Error("captcha");
    await ir(page, "https://www.amazon.com.br/"); // 1ª visita do perfil às vezes cai no captcha; passa depois da home
  }
  return await page.evaluate(() => {
    const brl = (s) => { const m = (s || "").match(/R\$\s?([\d.]+,\d{2})/); return m ? Number(m[1].replace(/\./g, "").replace(",", ".")) : null; };
    return [...document.querySelectorAll("#gridItemRoot, .zg-grid-general-faceout")].map((el) => {
      const root = el.closest("#gridItemRoot") || el;
      const a = root.querySelector('a[href*="/dp/"]');
      const asin = (a?.getAttribute("href") || "").match(/\/dp\/([A-Z0-9]{10})/)?.[1];
      const img = root.querySelector("img");
      const txt = root.innerText || "";
      const rank = Number((root.querySelector(".zg-bdg-text")?.textContent || "").replace(/\D/g, "")) || null;
      const pct = txt.match(/([\d.]+)\s?%/)?.[1];
      const antes = txt.match(/anteriormente:?\s*([\d.]+)/i)?.[1];
      const nota = Number((txt.match(/(\d,\d) de 5/) || [])[1]?.replace(",", ".")) || null;
      return { asin, titulo: img?.getAttribute("alt") || "", imagem: img?.getAttribute("src") || null, preco: brl(txt), rank, pct, antes, nota };
    }).filter((x, i, l) => x.asin && l.findIndex((y) => y.asin === x.asin) === i);
  });
}

// ---------- Mercado Livre ----------
async function mlMaisVendidos(page, cat) {
  await ir(page, `https://www.mercadolivre.com.br/mais-vendidos/${cat}`);
  if (/captcha|account-verification/.test(page.url())) throw new Error("muro do ML");
  return await page.evaluate(() => {
    const num = (el) => { if (!el) return null; const r = parseFloat((el.textContent || "").replace(/\./g, "")); if (!Number.isFinite(r)) return null; const c = el.parentElement?.querySelector(".andes-money-amount__cents"); return c ? r + Number(c.textContent) / 100 : r; };
    return [...document.querySelectorAll(".poly-card, .ui-search-result, .andes-card")].map((card) => {
      const a = card.querySelector("a.poly-component__title, a[href*='mercadolivre.com.br'], h3 a, a");
      const href = (a?.href || "").split("#")[0];
      const titulo = (card.querySelector(".poly-component__title, h3")?.textContent || a?.textContent || "").trim();
      const precos = card.querySelectorAll(".poly-price__current .andes-money-amount__fraction, .andes-money-amount__fraction");
      const de = card.querySelector("s .andes-money-amount__fraction, .andes-money-amount--previous .andes-money-amount__fraction");
      const img = card.querySelector("img");
      return { href, titulo, preco: num(card.querySelector(".poly-price__current .andes-money-amount__fraction") || precos[0]), de: num(de), imagem: img?.getAttribute("data-src") || img?.getAttribute("src") };
    }).filter((x) => x.href && x.titulo && /MLB|\/p\//.test(x.href));
  });
}
async function mlLinks(page, urls, tag) {
  if (!urls.length) return {};
  await ir(page, "https://www.mercadolivre.com.br/afiliados/linkbuilder");
  return await page.evaluate(async (urls, tag) => {
    const csrf = (document.cookie.match(/_csrf=([^;]+)/) || [])[1] || "";
    const map = {};
    for (let i = 0; i < urls.length; i += 15) {
      try {
        const r = await fetch("/affiliate-program/api/v2/affiliates/createLink", { method: "POST", credentials: "include",
          headers: { "content-type": "application/json", accept: "application/json", "x-csrf-token": csrf, "x-requested-with": "XMLHttpRequest" },
          body: JSON.stringify({ urls: urls.slice(i, i + 15), tag }) });
        ((await r.json()).urls || []).forEach((u) => { if (u.short_url) map[u.origin_url] = u.short_url; });
      } catch {}
      await new Promise((z) => setTimeout(z, 700));
    }
    return map;
  }, urls, tag);
}

// ---------- Mercado Livre: tendências de busca (API oficial; precisa do app de desenvolvedor no cofre) ----------
let mlTok = null;
async function mlTendencias(cats) {
  if (!E.ML_APP_ID || !E.ML_APP_SECRET) return null;
  if (!mlTok) {
    const r = await fetch("https://api.mercadolibre.com/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: E.ML_APP_ID, client_secret: E.ML_APP_SECRET }) });
    const j = await r.json();
    if (!j.access_token) throw new Error("token ML: " + JSON.stringify(j).slice(0, 120));
    mlTok = j.access_token;
  }
  const out = [];
  for (const cat of cats) {
    const r = await fetch(`https://api.mercadolibre.com/trends/MLB/${cat}`, { headers: { Authorization: "Bearer " + mlTok } });
    if (!r.ok) throw new Error(`trends ${cat}: ${r.status}`);
    (await r.json()).slice(0, 30).forEach((k, i) => out.push({ tipo: "termo", chave: k.keyword.toLowerCase(), posicao: i + 1, termo: k.keyword, extra: { categoria: cat, url_busca: k.url } }));
  }
  return out;
}

// ---------- principal ----------
const perfis = PERFIS.length ? PERFIS : Object.keys(SEGS);
let chrome = null;
try {
  if (SO.includes("amazon") || SO.includes("ml")) chrome = await abrirChrome();
  for (const perfil of perfis) {
    const seg = SEGS[perfil];
    log("==", perfil);
    if (SO.includes("amazon")) {
      for (const lista of ["mais_vendidos", "em_alta"]) {
        const itens = []; const erros = [];
        for (const cat of seg.amazon) {
          try {
            const xs = await amazonLista(chrome.page, cat, lista);
            log(`amazon ${lista} ${cat}: ${xs.length}`);
            xs.slice(0, 30).forEach((x, i) => itens.push({ tipo: "produto", chave: x.asin, posicao: x.rank || i + 1, titulo: x.titulo, plataforma: "amazon",
              url: `https://www.amazon.com.br/dp/${x.asin}`, afiliado_url: `https://www.amazon.com.br/dp/${x.asin}?tag=${TAG_AMZ}`, imagem: x.imagem, preco: x.preco, nota: x.nota,
              variacao: lista === "em_alta" ? "Novidade" : null, extra: { categoria: cat, antes: x.antes ? Number(String(x.antes).replace(/\./g, "")) : null } }));
          } catch (e) { erros.push(`${cat}: ${e.message}`); log("amazon erro", cat, e.message); }
          await sleep(rnd(5000, 9000));
        }
        await enviar(perfil, "amazon", lista, itens, erros.join("; "));
      }
    }
    if (SO.includes("ml")) {
      const prods = []; const erros = [];
      for (const cat of seg.ml_categorias) {
        try { const xs = await mlMaisVendidos(chrome.page, cat); log(`ml mais vendidos ${cat}: ${xs.length}`); xs.slice(0, 25).forEach((x, i) => prods.push({ ...x, cat, pos: i + 1 })); }
        catch (e) { erros.push(`${cat}: ${e.message}`); log("ml erro", cat, e.message); }
        await sleep(rnd(6000, 10000));
      }
      const links = await mlLinks(chrome.page, prods.map((p) => p.href), seg.ml_tag).catch(() => ({}));
      const itens = prods.map((p) => ({ tipo: "produto", chave: (p.href.match(/MLB-?\d+/) || [p.href])[0].replace("-", ""), posicao: p.pos, titulo: p.titulo, plataforma: "ml",
        url: p.href, afiliado_url: links[p.href] || null, imagem: p.imagem, preco: p.preco, preco_de: p.de && p.de > p.preco ? p.de : null, extra: { categoria: p.cat } }));
      if (prods.length && !Object.keys(links).length) erros.push("createLink não devolveu link (cookie do ML vencido?)");
      await enviar(perfil, "ml", "mais_vendidos", itens, erros.join("; "));
    }
    if (SO.includes("ml")) {
      try { const t = await mlTendencias(seg.ml_categorias); if (t) await enviar(perfil, "ml", "tendencia", t); else log("ml tendências: sem ML_APP_ID/ML_APP_SECRET no cofre (falta o app de desenvolvedor)"); }
      catch (e) { log("ml tendências erro", e.message); await enviar(perfil, "ml", "tendencia", [], e.message); }
    }
    if (SO.includes("google")) {
      try { const { itens, erros } = await coletarGoogle(seg, log); await enviar(perfil, "google", "*", itens, erros.join("; ")); }
      catch (e) { log("google erro", e.message); await enviar(perfil, "google", "*", [], e.message); }
    }
  }
} finally { await chrome?.fechar(); }

// servidor: Shopee + cruzamento + oferta pronta pra cada termo. Direto no host do EasyPanel (o proxy da Cloudflare corta
// em 100 s) e um segmento por vez (cada um leva 1 a 4 min).
if (!DRY) {
  const HOST = process.env.EM_ALTA_HOST || "https://ofertas-beta-painel.xktssy.easypanel.host";
  for (const perfil of perfis) {
    const r = await fetch(`${HOST}/api/cron/em-alta`, { method: "POST", headers: { "content-type": "application/json", "x-em-alta-secret": SEC }, body: JSON.stringify({ perfis: [perfil] }), signal: AbortSignal.timeout(320000) }).catch((e) => ({ status: "erro", text: async () => e.message }));
    log("cron em-alta", perfil, r.status, (await r.text()).slice(0, 300));
  }
}
