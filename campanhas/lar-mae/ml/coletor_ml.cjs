// 24/11 (Bruno: "o mercado livre tem que funcionar nesses grupos, assim como no ofertas maternas"):
// coletor ML pelo Chrome REAL dedicado do PC (porta 9225, mesmo do atualizador de links). Desde 24/11 ~11h o ML
// manda captcha pro acesso direto (n8n e curl), então os coletores "ML Auto" do n8n voltam vazios.
// A cada rodada: por perfil, sorteia 2 subcategorias, lê /ofertas?category=, gera meli.la em lote e manda pro /api/ingest.
// Uso: node coletor_ml.cjs [maternas|lar|mae ...]   (sem argumento = os 3)
// Agendado no Windows: tarefa "OfertasML-Coletor" (run.bat), a cada 30 min das 8h às 19h30.
const fs = require('fs');
const { abrirChrome, sleep } = require('D:/CLAUDE/motor-conteudo/atualizador-links/lib.cjs');
const E = Object.fromEntries(fs.readFileSync('D:/CLAUDE/.env.meta', 'utf8').split(/\r?\n/).map(l => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map(m => [m[1], m[2].replace(/^"|"$/g, '')]));
const SEC = E.CRON_SECRET_OFERTAS_BETA;
const CATS = {
  'ofertas-maternas': ['MLB420375', 'MLB420409', 'MLB420334', 'MLB1392', 'MLB420361', 'MLB5358', 'MLB5360', 'MLB420293', 'MLB1396', 'MLB420295', 'MLB420353', 'MLB420332'],
  'ofertas-lar': ['MLB1613', 'MLB438928', 'MLB1618', 'MLB264051', 'MLB436414', 'MLB436246', 'MLB438284'],
  'ofertas-mae': ['MLB199407', 'MLB1263', 'MLB1248', 'MLB29884', 'MLB6284', 'MLB278194', 'MLB455174', 'MLB439347'],
};
// tirar do grupo o que não é do tema (a subcategoria do ML mistura)
const FORA = {
  'ofertas-lar': /beb[eê]|infantil|crian[cç]a|maquiag|perfume|batom|esmalte/i,
  'ofertas-mae': /beb[eê]|infantil|crian[cç]a|kids|masculin|barba|barbear|\bhomem\b|pet\b|esparadrapo|fio dental|absorvente|incontin[eê]ncia|escova de dentes|pastas? de dente/i,
  'ofertas-maternas': /^$/,
};
// 26/11 (estudo produtos, Bruno: "pode aplicar as 5"): além das ofertas por categoria, 1 busca por rodada de
// enxoval/equipamento de marca conhecida pras Maternas (o que a equipe postava e o robô parou). Só marca boa, R$ 60 a 1.500.
const BUSCAS_ML = ['cadeira de alimentacao burigotto', 'cadeira de alimentacao maxi baby', 'cadeira de alimentacao galzerano', 'carrinho de bebe burigotto', 'carrinho de bebe cosco', 'carrinho de bebe galzerano', 'travel system safety 1st', 'baba eletronica motorola', 'baba eletronica maxi baby', 'berco portatil burigotto', 'berco portatil galzerano', 'banheira bebe burigotto', 'bomba tira leite medela', 'bomba tira leite philips avent', 'mamadeira philips avent', 'kit mamadeira lillo', 'bebe conforto cosco', 'cadeirinha carro burigotto', 'cadeira de descanso fisher price', 'cadeira de balanco bebe mastela', 'kit body bebe carters'];
// 10/12 (Bruno: "colocar mais posts lá, não simplesmente cortar"): básico de bebê que vende no ML, R$ 10 a 130.
const BUSCAS_BASICO = ['pomada bepantol baby', 'pomada hipoglos bebe', 'pomada desitin bebe', 'sabao liquido roupa de bebe', 'sabao liquido omo puro cuidado', 'amaciante bebe', 'amaciante comfort puro cuidado', 'lava roupas ola baby'];
const BASICO_OK = /bepantol|hipogl|desitin|sab[aã]o|lava.?roupas|amaciante/i;
// 27/12 (Garimpeira, Bruno: "Manda ver"): o que vendia no ML em dez/2025 e o robô nem buscava. 1 de algodão e 1 de
// brinquedo ou roupa por rodada; só com nota boa (ou sem nota no card).
const BUSCAS_ALGODAO = ['algodao quadrado bebe', 'algodao em quadrados', 'algodao hidrofilo bebe', 'quadrados de algodao higiene bebe'];
const BUSCAS_VOLTA = ['brinquedo montessori bebe', 'chocalho bebe', 'mordedor bebe', 'mobile berco bebe', 'brinquedo educativo bebe', 'kit body bebe', 'kit mijao bebe', 'macacao bebe algodao', 'pijama bebe', 'kit meia bebe', 'conjunto bebe verao'];
const ALGODAO_OK = /algod[aã]o (quadrado|hidr[oó]filo|em (disco|bola|rolo|quadrad))|quadrad(os?|inhos?) de algod|(discos?|bol(as|inhas)) de algod/i;
const VOLTA_OK = /brinquedo|montessori|chocalho|mordedor|m[oó]bile|pel[uú]cia|\bbod(y|ies)\b|mij[aã]o|macac[aã]o|pijama|\bmeias?\b|conjunto/i;
const BEBE_OK = /beb[eê]|infantil|rec[eé]m/i;
const MARCA_BOA = /burigotto|galzerano|cosco|kiddo|maxi ?baby|voyage|safety 1st|chicco|fisher.?price|clingo|motorola|philips|avent|infanti\b|tutti baby|multikids|mastela|dican|\bkuka\b|lillo|\bnuk\b|\bmam\b|tommee|dr\.? ?brown|medela|lansinoh|carter|pimpolho|hering|\bbuba\b|munchkin|skip ?hop|\bjoie\b|graco|maxi-?cosi|abc design|litet|intelbras|bright starts|baby einstein/i;
const args = process.argv.slice(2).map(a => `ofertas-${a}`).filter(a => CATS[a]);
const perfis = args.length ? args : Object.keys(CATS);
const sorteia = (l, n) => [...l].sort(() => Math.random() - 0.5).slice(0, n);

async function lerOfertas(page, cat) {
  await page.goto(/^https?:/.test(cat) ? cat : 'https://www.mercadolivre.com.br/ofertas?category=' + cat, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  await sleep(3500);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2)); await sleep(1200);
  return page.evaluate(() => {
    const preco = el => { if (!el) return null; const f = el.querySelector('.andes-money-amount__fraction')?.textContent; if (!f) return null; const c = el.querySelector('.andes-money-amount__cents')?.textContent || '00'; return parseFloat(f.replace(/\./g, '') + '.' + c); };
    return [...document.querySelectorAll('div.poly-card')].map(card => {
      const a = card.querySelector('a.poly-component__title') || [...card.querySelectorAll('a[href*="MLB"]')].find(x => !/click1/.test(x.href));
      const href = a?.href || '';
      // 28/12: código do PRÓPRIO produto. Antes pegava o 1º "MLB" do endereço, que em /up/MLBU... é o da campanha (deal):
      // vários produtos viravam 1 só. Patrocinado (click1) vinha com o rastreio do anúncio e o ML recusava ("sem_link").
      const caminho = href.split('?')[0].split('#')[0]; const patro = /\/\/click\d*\./.test(href);
      const item = (href.match(/[?&#]wid=MLB(\d{6,})/) || href.match(/item_id(?:%3A|:)MLB(\d{6,})/i) || [])[1];
      const catalogo = patro && (href.match(/[?&#]searchVariation=MLB(\d{6,})/) || [])[1];
      const doCaminho = !patro && (caminho.match(/MLB-?(\d{6,})/i) || [])[1];
      const cod = doCaminho || catalogo || item; const m = cod && [0, cod];
      const url = patro ? (item ? 'https://produto.mercadolivre.com.br/MLB-' + item + '-_JM' : '') : caminho;
      const img = card.querySelector('img'); const src = img?.getAttribute('data-src') || img?.src || '';
      const atual = card.querySelector('.poly-price__current'); const antes = card.querySelector('s.andes-money-amount--previous');
      const desc = (card.querySelector('.andes-money-amount__discount')?.textContent || '').match(/(\d+)%/);
      const txt = card.innerText;
      return { mlb: m ? 'MLB' + m[1] : null, url, titulo: (a?.textContent || '').trim(), imagem: /^https:\/\/http2\.mlstatic/.test(src) ? src.split('?')[0].replace(/\.webp$/i, '.jpg') : null,
        preco: preco(atual), de: preco(antes), desconto: desc ? +desc[1] : null, full: /FULL/.test(txt), internacional: /compra internacional|envio internacional/i.test(txt), frete: /Frete grátis|Chegará grátis/i.test(txt), nota: parseFloat((txt.match(/\b([1-5],\d)\b/) || [])[1]?.replace(',', '.')) || null };
    }).filter(p => p.mlb && p.url && p.titulo && p.imagem && p.preco && !p.internacional); // 26/11: compra internacional do ML nunca (Bruno)
  });
}

// recado do robô pro painel: monitor_resumo id 91 (o alerta do WhatsApp lê daqui)
async function avisaPainel(s) {
  if (process.env.TESTE_RESERVA) return;
  const estado = !s.produtos ? 'bloqueado' : s.reserva ? 'reserva' : s.links ? 'ok' : 'deslogado';
  try {
    const k = E.SUPABASE_SERVICE_ROLE_OFERTAS_BETA;
    const r = await fetch('https://qkherjtsvakmpkxebuwy.supabase.co/rest/v1/monitor_resumo', { method: 'POST', headers: { apikey: k, authorization: 'Bearer ' + k, 'content-type': 'application/json', prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify({ id: 91, atualizado_em: new Date().toISOString(), dados: { robo: 'ml', estado, ...s } }) });
    console.log('sinal', estado, r.status);
  } catch (e) { console.log('sinal falhou', e.message); }
}

// 10/12 (Bruno: "manda ver no 1"): o login deste Chrome caiu > usa a sessão da conta do Manual que o painel guarda
// (extensão Buscador Geek). Só aceita link com a nossa etiqueta, senão a venda cairia na conta errada.
async function linksReserva(urls) {
  const out = {};
  try {
    const s = await (await fetch('https://app.buscadorgeek.com.br/api/extensao/sessao?perfil=ofertas-maternas&loja=ml', { headers: { 'x-extensao-secret': E.EXTENSAO_SECRET } })).json();
    const csrf = (String(s.cookie || '').match(/(?:^|;\s*)_csrf=([^;]+)/) || [])[1];
    if (!csrf) { console.log('reserva: painel sem sessao'); return out; }
    for (let i = 0; i < urls.length; i += 20) {
      const r = await fetch('https://www.mercadolivre.com.br/affiliate-program/api/v2/affiliates/createLink', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json', origin: 'https://www.mercadolivre.com.br', referer: 'https://www.mercadolivre.com.br/afiliados/linkbuilder', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', 'x-csrf-token': decodeURIComponent(csrf), cookie: s.cookie }, body: JSON.stringify({ urls: urls.slice(i, i + 20), tag: E.ML_TAG_MATERNA }) });
      if (!r.ok) { console.log('reserva', r.status); break; }
      for (const u of (await r.json()).urls || []) if (u.short_url && u.origin_url && u.tag === E.ML_TAG_MATERNA) out[u.origin_url] = u.short_url;
    }
  } catch (e) { console.log('reserva falhou', e.message); }
  console.log('reserva gerou', Object.keys(out).length, 'de', urls.length);
  return out;
}

async function gerarLinks(page, urls) {
  await page.goto('https://www.mercadolivre.com.br/afiliados/linkbuilder', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
  await sleep(3000);
  // 01/01/2027: login vencido manda pra tela de entrar e o evaluate morria no meio; agora devolve vazio e cai na reserva
  if (/\/login|\/lgz\//.test(page.url())) { console.log('chrome deslogado, vou pra reserva'); return {}; }
  return page.evaluate(async (urls, tag) => {
    const csrf = (document.cookie.match(/_csrf=([^;]+)/) || [])[1] || '';
    const out = {};
    for (let i = 0; i < urls.length; i += 20) {
      try {
        const x = await fetch('https://www.mercadolivre.com.br/affiliate-program/api/v2/affiliates/createLink', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', accept: 'application/json', 'x-csrf-token': csrf, 'x-requested-with': 'XMLHttpRequest' }, body: JSON.stringify({ urls: urls.slice(i, i + 20), tag }) });
        const j = await x.json();
        for (const u of j.urls || []) if (u.short_url) out[u.origin_url || u.url || u.long_url] = u.short_url;
        (j.urls || []).forEach((u, k) => { if (u.short_url && !Object.values(out).includes(u.short_url)) out[urls[i + k]] = u.short_url; });
      } catch (e) {}
    }
    return out;
  }, urls, E.ML_TAG_MATERNA).catch(e => { console.log('links pelo chrome falhou:', e.message); return {}; });
}

(async () => {
  const { page, fechar } = await abrirChrome(false);
  const sinal = { produtos: 0, links: 0 }; // 10/12: vira aviso no WhatsApp (src/lib/logins.ts)
  try {
    for (const perfil of perfis) {
      const prods = [];
      for (const cat of sorteia(CATS[perfil], 2)) {
        const l = await lerOfertas(page, cat);
        prods.push(...l.filter(p => !FORA[perfil].test(p.titulo)));
        console.log(perfil, cat, l.length, 'cards');
      }
      if (perfil === 'ofertas-maternas') {
        const kw = sorteia(BUSCAS_ML, 1)[0];
        const l = (await lerOfertas(page, 'https://lista.mercadolivre.com.br/' + kw.replace(/ /g, '-'))).filter(p => MARCA_BOA.test(p.titulo) && p.preco >= 60 && p.preco <= 1500).slice(0, 12);
        l.forEach(p => { p.equipamento = true; });
        prods.push(...l);
        console.log(perfil, 'busca', kw, l.length, 'de marca boa');
        const kb = sorteia(BUSCAS_BASICO, 1)[0];
        const lb = (await lerOfertas(page, 'https://lista.mercadolivre.com.br/' + kb.replace(/ /g, '-'))).filter(p => BASICO_OK.test(p.titulo) && p.preco >= 10 && p.preco <= 130).slice(0, 8);
        prods.push(...lb);
        console.log(perfil, 'basico', kb, lb.length);
        for (const [q, ok, max] of [[sorteia(BUSCAS_ALGODAO, 1)[0], t => ALGODAO_OK.test(t), 50], [sorteia(BUSCAS_VOLTA, 1)[0], t => VOLTA_OK.test(t) && BEBE_OK.test(t), 130]]) {
          const lv = (await lerOfertas(page, 'https://lista.mercadolivre.com.br/' + q.replace(/ /g, '-'))).filter(p => ok(p.titulo) && p.preco >= 10 && p.preco <= max && (p.nota == null || p.nota >= 4.5)).slice(0, 8);
          prods.push(...lv);
          console.log(perfil, 'volta', q, lv.length);
        }
      }
      const unicos = [...new Map(prods.map(p => [p.mlb, p])).values()];
      if (!unicos.length) { console.log(perfil, 'nada (captcha?)'); continue; }
      let links = process.env.TESTE_RESERVA ? {} : await gerarLinks(page, unicos.map(p => p.url));
      if (!Object.keys(links).length) { links = await linksReserva(unicos.map(p => p.url)); if (Object.keys(links).length) sinal.reserva = (sinal.reserva || 0) + Object.keys(links).length; }
      sinal.produtos += unicos.length; sinal.links += Object.keys(links).length;
      const tot = { novo: 0, dup: 0, sem_link: 0, outro: 0 };
      for (const p of unicos) {
        const af = links[p.url]; if (!af) { tot.sem_link++; continue; }
        const promo = {}; if (p.full) promo.full = true; if (p.frete) promo.frete_gratis = true; if (p.nota >= 4) promo.rating = p.nota; if (p.equipamento) promo.equipamento = true;
        const body = { source: 'auto', source_ref: 'ml_' + p.mlb, platform: 'ml', kind: 'produto', url: af, affiliate_url: af, title: p.titulo.slice(0, 500), image_url: p.imagem,
          price_current: p.preco, price_original: p.de && p.de > p.preco ? p.de : null, discount_pct: p.desconto ?? (p.de > p.preco ? Math.round((1 - p.preco / p.de) * 100) : null), promo_meta: Object.keys(promo).length ? promo : null, perfil };
        const r = await fetch('https://app.buscadorgeek.com.br/api/ingest', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ingest-secret': SEC }, body: JSON.stringify(body) });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j.deduped) tot.dup++; else if (r.ok && !j.skipped) tot.novo++; else tot.outro++;
      }
      console.log(new Date().toISOString(), perfil, unicos.length, 'produtos', JSON.stringify(tot));
    }
    if (perfis.length > 1) await avisaPainel(sinal);
  } finally { await fechar(); }
})().catch(e => { console.error('ERRO', e.message); process.exit(1); });
