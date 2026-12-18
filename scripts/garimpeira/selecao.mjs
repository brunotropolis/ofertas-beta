// Garimpeira: seleção diária com defesa por produto (skill /garimpeira).
// Junta 4 prateleiras: estoque de ofertas do perfil Maternas (draft), aba Em alta de hoje, busca ativa na Shopee pelos
// produtos que a equipe vendia, e os campeões da equipe. Dá nota pelo que o cérebro aprendeu (família forte, faixa de
// preço da equipe, campeão da equipe, vendeu recente, temporada) e escreve a defesa de cada escolha.
//
// Uso:
//   node scripts/garimpeira/selecao.mjs [--n 12] [--sem-busca]          # só monta a pauta (nada muda)
//   node scripts/garimpeira/selecao.mjs --agendar <arquivo-pauta> [--ids 1,3,5] [--inicio 9] [--fim 17]
//       agenda a pauta (ou só os números escolhidos) na fila: cria a oferta pela porta /api/ingest quando ela ainda não
//       existe, e põe na publication_queue com hora marcada. Campanhas: MATERNAS sempre, + FRALDAS (fralda) ou
//       + ENXOVAL (enxoval, passeio, banho, amamentação, maternidade, roupa, sono).
// Saída: .saida/pauta-AAAA-MM-DD.json (fora do git) + texto no terminal.
import fs from "fs";
import crypto from "crypto";
import { U, H, todos } from "./_db.mjs";
import { familiaDoTitulo, norm } from "./categorias.mjs";

const env = Object.fromEntries(fs.readFileSync("D:/CLAUDE/.env.meta", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, "")]; }));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const tem = (k) => process.argv.includes(k);
const SAIDA = new URL("./.saida/", import.meta.url);
const PERFIL = "8e8332fa-ebd8-41d5-948f-21bb6cd27a97";
// created_by preenchido = item manual: NÃO come o teto do automático, soma por cima (teste lado a lado, Bruno 07/12)
const CRIADOR = "377d4653-9a42-47ee-b4e6-e871635464b4"; // perfil admin do Bruno (mesmo que a aba Em alta usa)
const CAMP = { MATERNAS: "c3fa658f-fb1d-4a65-a978-3576506e62a0", ENXOVAL: "5a6c841c-064d-403d-8fc4-cbc01b9cea2f", FRALDAS: "e57e215a-ea44-4afb-a72d-573d9d7fc027" };
const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const mesAgora = +hoje.slice(5, 7);
const R = (v) => (v == null ? "?" : "R$ " + Number(v).toFixed(2).replace(".", ","));

// lista de bloqueio do painel (mesma regra do src/lib/bloqueados.ts): o publicador barra, então nem entra na pauta
const BLOQ = (await todos(`produtos_bloqueados?select=id,termo,excecao,perfil_id&ativo=is.true&order=id`)).filter((b) => !b.perfil_id || b.perfil_id === PERFIL);
const semAcento = (t) => (t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
const bloqueado = (titulo) => {
  const t = semAcento(titulo);
  return BLOQ.find((b) => { const x = semAcento(b.termo).trim(); return x && t.includes(x) && !(b.excecao || "").split("|").map((e) => semAcento(e).trim()).filter(Boolean).some((e) => t.includes(e)); })?.termo ?? null;
};

// ---------------------------------------------------------------- agendar
if (tem("--agendar")) {
  const arq = arg("--agendar");
  const pauta = JSON.parse(fs.readFileSync(arq, "utf8"));
  const ids = arg("--ids") ? arg("--ids").split(",").map(Number) : pauta.itens.map((x) => x.n);
  const itens = pauta.itens.filter((x) => ids.includes(x.n));
  const ini = +arg("--inicio", 9), fim = +arg("--fim", 17);
  const passo = itens.length > 1 ? ((fim - ini) * 60) / (itens.length - 1) : 0;
  const base = new Date(`${hoje}T00:00:00-03:00`);
  const agoraMs = Date.now() + 10 * 60e3;
  const last = await (await fetch(U + "publication_queue?select=position&order=position.desc&limit=1", { headers: H })).json();
  let pos = (last[0]?.position ?? 0) + 1;
  const HJ = { ...H, "Content-Type": "application/json", Prefer: "return=representation" };
  for (const [i, it] of itens.entries()) {
    let quando = new Date(base.getTime() + (ini * 60 + i * passo) * 60e3);
    if (quando.getTime() < agoraMs) quando = new Date(agoraMs + i * 20 * 60e3); // horário já passou: espalha a partir de agora
    const bl = bloqueado(it.titulo);
    if (bl) { console.log(`#${it.n} FORA: lista de bloqueio (${bl}) · ${it.titulo.slice(0, 60)}`); continue; }
    let offerId = it.offer_id;
    if (!offerId) {
      const r = await fetch("https://app.buscadorgeek.com.br/api/ingest", {
        method: "POST", headers: { "content-type": "application/json", "x-ingest-secret": env.CRON_SECRET_OFERTAS_BETA },
        body: JSON.stringify({ source: "manual", source_ref: `garimpeira_${it.plataforma}_${it.chave}`.slice(0, 200), platform: it.plataforma, kind: "produto", url: it.url, affiliate_url: it.afiliado_url, title: it.titulo, image_url: it.imagem || null, price_current: it.preco ?? null, price_original: it.preco_de && it.preco_de > it.preco ? it.preco_de : null, perfil: "ofertas-maternas", source_channel: "garimpeira", promo_meta: { garimpeira: { dia: hoje, nota: it.nota, familia: it.familia } } }),
      });
      const j = await r.json().catch(() => ({}));
      offerId = j.offer_id || j.id;
      if (!offerId && j.deduped) { const o = await (await fetch(U + `offers?select=id&source_ref=eq.${encodeURIComponent(`garimpeira_${it.plataforma}_${it.chave}`.slice(0, 200))}&limit=1`, { headers: H })).json(); offerId = o[0]?.id; }
      if (!offerId) { console.log(`#${it.n} NÃO criou a oferta:`, JSON.stringify(j).slice(0, 200)); continue; }
    }
    const camps = [CAMP.MATERNAS, ...(it.campanhas || []).map((c) => CAMP[c]).filter(Boolean)];
    const q = await (await fetch(U + "publication_queue", { method: "POST", headers: HJ, body: JSON.stringify({ offer_id: offerId, campaign_ids: [...new Set(camps)], position: pos++, scheduled_at: quando.toISOString(), status: "pending", created_by: CRIADOR }) })).json();
    const pm = (await (await fetch(U + `offers?select=promo_meta&id=eq.${offerId}`, { headers: H })).json())[0]?.promo_meta || {};
    // marca na própria oferta (vale em qualquer máquina): o relatorio.mjs mede depois se vendeu
    await fetch(U + `offers?id=eq.${offerId}`, { method: "PATCH", headers: HJ, body: JSON.stringify({ status: "queued", promo_meta: { ...pm, garimpeira: { dia: hoje, hora: quando.toISOString(), nota: it.nota, familia: it.familia, pros: it.pros.slice(0, 4), curadoria: it.curadoria || null, origem: it.origem, tipo: it.tipo || null } } }) });
    const hBRT = new Date(quando.getTime() - 3 * 3600e3).toISOString().slice(11, 16);
    console.log(`#${it.n} ${hBRT} ${q[0]?.id ? "na fila" : "ERRO " + JSON.stringify(q).slice(0, 150)} · ${it.titulo.slice(0, 60)} · ${R(it.preco)}`);
  }
  process.exit(0);
}

// ---------------------------------------------------------------- montar a pauta
const cerebro = JSON.parse(fs.readFileSync(new URL("cerebro.json", SAIDA), "utf8"));
const FAM = Object.fromEntries(cerebro.familias.map((f) => [f.familia, f]));
const STOP = new Set("de da do das dos para com sem e o a os as em por kit un unidades unidade und pacote pack bebe infantil baby premium cor tamanho novo nova original".split(" "));
const tokens = (s) => new Set(norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
const parecido = (a, b) => { const A = tokens(a), B = tokens(b); if (!A.size || !B.size) return 0; let c = 0; for (const t of A) if (B.has(t)) c++; return c / Math.min(A.size, B.size); };
const FORA = new Set(["Outros", "Fralda (tamanho ?)", "Casa (lixeira, aspirador, mop, piscina)", "Beleza e perfumaria (Natura, Boticário)"]);
const ENX = /^(Quarto|Passeio|Banho|Amamenta|Maternidade|Roupa de beb|Sono|Babá)/;

// O que buscar na Shopee: palavras dos campeões da equipe nas famílias em que mais perdemos.
const BUSCAS = {
  "Fralda RN": ["fralda rn huggies", "fralda rn pampers", "fralda turma da monica rn"],
  "Fralda P": ["fralda p pampers", "fralda p huggies"],
  "Amamentação (sutiã, absorvente, bomba, armazenar)": ["absorvente para seios", "bomba tira leite eletrica", "pote armazenar leite materno"],
  "Livro infantil": ["livro infantil bebe box", "livro de banho bebe"],
  "Roupa de bebê": ["body bebe kit", "meia antiderrapante bebe", "mijao bebe kit"],
  "Passeio (canguru, carrinho, cadeirinha, bolsa)": ["canguru ergonomico bebe", "bolsa maternidade"],
  "Sono (ruído branco, casulo, cobertor, travesseiro)": ["saco de dormir bebe", "travesseiro antirrefluxo bebe", "manta bebe microfibra"],
  "Maternidade (mala, roupa da mãe, gestante)": ["camisola amamentacao", "calcinha pos parto"],
  "Algodão": ["algodao quadrado bebe"],
  "Mamadeira e alimentação": ["kit introducao alimentar silicone", "cadeira alimentacao portatil bebe"],
  "Chupeta e prendedor": ["chupeta bebe", "prendedor de chupeta"],
};

async function shopeeBusca(keyword, limit = 8) {
  const body = JSON.stringify({ query: `{productOfferV2(keyword:${JSON.stringify(keyword)},sortType:2,limit:${limit}){nodes{itemId shopId productName imageUrl priceMin priceMax sales ratingStar priceDiscountRate offerLink productLink}}}` });
  for (let t = 0; t < 3; t++) {
    if (t) await new Promise((r) => setTimeout(r, 800 * t));
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHash("sha256").update(`${env.SHOPEE_APP_ID}${ts}${body}${env.SHOPEE_APP_SECRET}`).digest("hex");
    const r = await fetch("https://open-api.affiliate.shopee.com.br/graphql", { method: "POST", headers: { "content-type": "application/json", authorization: `SHA256 Credential=${env.SHOPEE_APP_ID},Timestamp=${ts},Signature=${sig}` }, body }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (j?.data?.productOfferV2) return j.data.productOfferV2.nodes || [];
  }
  return [];
}

// 1) prateleiras
const cand = [];
const pool = await todos(`offers?select=id,platform,title,price_current,price_original,coupon_code,url,affiliate_url,image_url,source,campeao,kind&perfil_id=eq.${PERFIL}&status=eq.draft&kind=eq.produto&expires_at=gt.${new Date().toISOString()}`);
for (const o of pool) if (o.title && o.platform) cand.push({ origem: "estoque", offer_id: o.id, plataforma: o.platform, titulo: o.title, preco: o.price_current, preco_de: o.price_original, cupom: o.coupon_code, url: o.url, afiliado_url: o.affiliate_url, imagem: o.image_url, chave: o.id });
const alta = await todos(`em_alta?select=fonte,lista,titulo,plataforma,url,afiliado_url,imagem,preco,preco_de,vendidos,chave,offer_id,posicao&perfil=eq.ofertas-maternas&dia=eq.${hoje}&tipo=eq.produto`);
for (const a of alta) if (a.afiliado_url && a.url && ["amazon", "shopee", "ml"].includes(a.plataforma) && !a.offer_id) cand.push({ origem: `em alta (${a.fonte} ${a.lista.replace("_", " ")}${a.posicao ? " #" + a.posicao : ""})`, plataforma: a.plataforma, titulo: a.titulo, preco: a.preco, preco_de: a.preco_de, vendidos: a.vendidos, url: a.url, afiliado_url: a.afiliado_url, imagem: a.imagem, chave: a.chave });
if (!tem("--sem-busca")) {
  for (const [fam, kws] of Object.entries(BUSCAS)) for (const kw of kws) {
    for (const n of await shopeeBusca(kw)) cand.push({ origem: `busca shopee "${kw}"`, familia_busca: fam, plataforma: "shopee", titulo: n.productName, preco: Number(n.priceMin) || null, preco_de: n.priceDiscountRate && n.priceMin ? +(n.priceMin / (1 - n.priceDiscountRate / 100)).toFixed(2) : null, vendidos: n.sales, nota_loja: Number(n.ratingStar) || null, url: n.productLink, afiliado_url: n.offerLink, imagem: n.imageUrl, chave: `${n.shopId}.${n.itemId}` });
    await new Promise((r) => setTimeout(r, 300));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shopeeCand = (n) => ({ plataforma: "shopee", titulo: n.productName, preco: Number(n.priceMin) || null, preco_de: n.priceDiscountRate && n.priceMin ? +(n.priceMin / (1 - n.priceDiscountRate / 100)).toFixed(2) : null, vendidos: n.sales, nota_loja: Number(n.ratingStar) || null, url: n.productLink, afiliado_url: n.offerLink, imagem: n.imageUrl, chave: `${n.shopId}.${n.itemId}` });
const BEBE = /beb|infantil|recem|nascid|crianca|kids|maternidade|gestante|amament|fralda|chupeta|mamadeira|berco|enxoval|papinha|gravida|pos.parto|baby|mamae/;

// Google: termos subindo / em alta agora (aba Em alta, perfil maternas). Com produto pronto entra direto; sem produto, busca na Shopee.
const termos = await todos(`em_alta?select=lista,termo,titulo,plataforma,url,afiliado_url,imagem,preco,preco_de,vendidos,chave,score,offer_id&perfil=eq.ofertas-maternas&dia=eq.${hoje}&tipo=eq.termo`);
let nGoogle = 0;
for (const t of termos.filter((t) => t.termo || t.titulo).sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, 15)) {
  const rot = `google ${t.lista === "subindo" ? "subindo" : "em alta agora"}: "${t.termo || t.titulo}"`;
  if (t.afiliado_url && t.url && t.titulo && ["amazon", "shopee", "ml"].includes(t.plataforma) && !t.offer_id) { cand.push({ origem: rot, novo: "google", plataforma: t.plataforma, titulo: t.titulo, preco: t.preco, preco_de: t.preco_de, vendidos: t.vendidos, url: t.url, afiliado_url: t.afiliado_url, imagem: t.imagem, chave: t.chave }); nGoogle++; }
  else if (!tem("--sem-busca") && t.termo) { for (const n of await shopeeBusca(t.termo, 4)) { cand.push({ ...shopeeCand(n), origem: rot, novo: "google" }); nGoogle++; } await sleep(300); }
}

// Concorrentes: posts dos grupos de achadinhos monitorados (monitor_msgs, 3 dias). Produto de bebê/mãe que 2+ grupos postaram
// e a gente não: procura o mesmo produto na Shopee (link nosso de afiliado).
const conc = await todos(`monitor_msgs?select=grupo_nome,texto,preco&enviado_em=gte.${new Date(Date.now() - 3 * 86400e3).toISOString()}`);
const prods = {};
for (const m of conc) {
  const linhas = (m.texto || "").split("\n").map((l) => l.replace(/[*_~]/g, "").trim())
    .filter((l) => l.length > 8 && !/https?:|whatsapp\.com|\.com\.br|\.la\/|\.to\//i.test(l) && !/^\W*(de |por |r\$|link|compre|cupom|use o|entre|resgate|aproveite|confira|frete|oferta|promo)/i.test(l));
  const titulo = linhas[0]; if (!titulo) continue;
  const fam = familiaDoTitulo(titulo);
  const ESPEC = /^(Fralda|Amamenta|Chupeta|Pomada|Mustela|Algod|Len)/; // famílias que já são de bebê por si
  if (FORA.has(fam) || fam === 'Outros' || (!BEBE.test(norm(titulo)) && !ESPEC.test(fam))) continue;
  const k = [...tokens(titulo)].slice(0, 5).join(" "); if (!k) continue;
  const x = (prods[k] ??= { titulo, grupos: new Set(), posts: 0 }); x.grupos.add(m.grupo_nome); x.posts++;
}
const topConc = Object.values(prods).filter((x) => x.grupos.size >= 2).sort((a, b) => b.grupos.size - a.grupos.size || b.posts - a.posts).slice(0, 15);
let nConc = 0;
if (!tem("--sem-busca")) for (const x of topConc) {
  const achados = (await shopeeBusca([...tokens(x.titulo)].slice(0, 7).join(" "), 5)).map((n) => ({ n, s: parecido(x.titulo, n.productName) })).filter((y) => y.s >= 0.5 && (BEBE.test(norm(y.n.productName)) || /^(Fralda|Amamenta|Chupeta|Pomada|Mustela|Algod|Len)/.test(familiaDoTitulo(y.n.productName)))).sort((a, b) => (b.n.sales || 0) - (a.n.sales || 0));
  if (achados[0]) { cand.push({ ...shopeeCand(achados[0].n), origem: `concorrentes: ${x.grupos.size} grupos postaram ${x.posts}x em 3 dias`, novo: "concorrentes", conc_grupos: x.grupos.size }); nConc++; }
  await sleep(300);
}

// 2) vendas recentes (14 dias ML/Shopee; Amazon mês corrente e anterior por produto) e o que já saiu nos últimos 3 dias
const d14 = new Date(Date.now() - 14 * 86400e3).toISOString();
const vendas = await todos(`affiliate_sales?select=source,product_name,units,commission,status&or=(sold_at.gte.${d14},and(source.eq.amazon,period_start.gte.${new Date(Date.now() - 40 * 86400e3).toISOString().slice(0, 10)}))`);
const vend = vendas.filter((v) => v.product_name && !/cancel/i.test(v.status || "") && !/^outros|none/i.test(v.product_name));
const recentes = await todos(`publication_queue?select=published_at,offer:offers(title)&status=eq.published&published_at=gte.${new Date(Date.now() - 3 * 86400e3).toISOString()}`);
const jaSaiu = recentes.map((r) => r.offer?.title).filter(Boolean);
const naFila = (await todos(`publication_queue?select=offer:offers(title)&status=eq.pending`)).map((r) => r.offer?.title).filter(Boolean);

// 3) nota + defesa
const vistos = new Set();
const out = [];
for (const c of cand) {
  const k = [...tokens(c.titulo)].slice(0, 6).join(" ");
  if (bloqueado(c.titulo)) continue;
  if (!k || vistos.has(k + c.plataforma)) continue; vistos.add(k + c.plataforma);
  let fam = familiaDoTitulo(c.titulo);
  if (fam === "Outros" && c.familia_busca) fam = c.familia_busca;
  if (FORA.has(fam)) continue;
  const f = FAM[fam]; if (!f) continue;
  const e = f.equipe || {}, a = f.agora || {};
  if (!c.preco) continue;
  const pros = [], contras = [];
  let nota = 2 * Math.log(1 + (e.vendas_semana || 0)) + 0.5 * Math.min(e.vendas_por_post || 0, 6);
  const gap = e.vendas_semana ? Math.max(0, (e.vendas_semana - (a.vendas_semana || 0)) / e.vendas_semana) : 0;
  nota += 2 * gap;
  pros.push(`${fam}: a equipe vendia ${Math.round(e.vendas_semana || 0)}/semana, hoje ${Math.round(a.vendas_semana || 0)}`);
  const med = e.preco_mediano;
  if (med) {
    if (c.preco <= med * 1.25) { nota += 1.5; pros.push(`preço ${R(c.preco)} na faixa que a equipe vendia (mediana ${R(med)})`); }
    else if (c.preco > med * 2) { nota -= 2; contras.push(`caro pra família: ${R(c.preco)} contra mediana ${R(med)} da equipe`); }
    else contras.push(`um pouco acima da faixa da equipe (${R(med)})`);
  }
  const camp = (f.campeoes_da_equipe || []).map((p) => ({ p, s: parecido(c.titulo, p.produto) })).sort((x, y) => y.s - x.s)[0];
  if (camp && camp.s >= 0.6) { nota += 2 + Math.min(camp.p.dias_postado / 20, 1.5); pros.push(`igual a campeão da equipe "${camp.p.produto.slice(0, 50)}" (${camp.p.dias_postado} dias postado${camp.p.ml_vendido_mar_out ? `, ${camp.p.ml_vendido_mar_out} vendidos no ML mar-out` : ""})`); }
  let und = 0; for (const v of vend) if (parecido(c.titulo, v.product_name) >= 0.7) und += v.units || 1;
  if (und) { nota += Math.min(und / 3, 2.5); pros.push(`vendeu ${und} nas nossas lojas nos últimos dias`); }
  if (c.vendidos) { nota += Math.min(Math.log10(1 + c.vendidos) / 2, 1.5); pros.push(`${c.vendidos.toLocaleString("pt-BR")} vendidos na loja`); }
  if (c.origem.startsWith("em alta")) nota += 0.7;
  if (c.conc_grupos) { nota += Math.min(c.conc_grupos / 2, 2); pros.push(`${c.conc_grupos} grupos concorrentes postaram nos últimos 3 dias`); }
  if (c.novo === "google") { nota += 1; pros.push("buscado no Google agora"); }
  if ((f.meses_fortes || []).includes(mesAgora)) { nota += 0.5; pros.push("mês forte dessa família"); }
  if (c.preco_de && c.preco_de > c.preco * 1.2) { nota += 0.5; pros.push(`${Math.round((1 - c.preco / c.preco_de) * 100)}% de desconto`); }
  if (c.cupom) { nota += 0.3; pros.push(`cupom ${c.cupom}`); }
  if (c.preco < 10) { nota -= 2; contras.push("barato demais (costuma ser item de baixa qualidade)"); }
  if (c.nota_loja && c.nota_loja < 4.5) { nota -= 1; contras.push(`avaliação ${c.nota_loja}`); }
  if (jaSaiu.some((t) => parecido(c.titulo, t) >= 0.8)) { nota -= 3; contras.push("já saiu nos últimos 3 dias"); }
  if (naFila.some((t) => parecido(c.titulo, t) >= 0.8)) { nota -= 4; contras.push("já está na fila"); }
  const campanhas = /^Fralda/.test(fam) ? ["FRALDAS"] : ENX.test(fam) ? ["ENXOVAL"] : [];
  const tipo = (camp && camp.s >= 0.6) || und ? "provado" : "novidade"; // novidade = não é campeão da equipe nem vendeu pra gente
  out.push({ ...c, familia: fam, tipo, nota: +nota.toFixed(2), pros, contras, campanhas });
}

// --abastecer-shopee [--max 8]: (18/12, Bruno) a Garimpeira não posta mais, mas a busca dela era o que trazia Shopee
// pro estoque (o coletor automático traz 2 a 11 por dia). Aqui só GRAVA as melhores da busca como oferta source=auto
// (status draft); quem escolhe e posta é o publicador automático, pelas regras dele. Nada vai pra fila.
if (tem("--abastecer-shopee")) {
  const MAX = +arg("--max", 8), fam = {}, feitas = [];
  const lista = out.filter((c) => c.plataforma === "shopee" && !c.offer_id && c.chave && c.afiliado_url && c.imagem && c.nota >= 6
    && !c.contras.some((x) => /já (saiu|está)|barato demais/.test(x))).sort((a, b) => b.nota - a.nota);
  for (const c of lista) {
    if (feitas.length >= MAX) break;
    if ((fam[c.familia] || 0) >= 2 || feitas.some((x) => parecido(x.titulo, c.titulo) >= 0.75)) continue;
    const r = await fetch("https://app.buscadorgeek.com.br/api/ingest", {
      method: "POST", headers: { "content-type": "application/json", "x-ingest-secret": env.CRON_SECRET_OFERTAS_BETA },
      body: JSON.stringify({ source: "auto", source_ref: `garimpeira_shopee_${c.chave}`.slice(0, 200), platform: "shopee", kind: "produto", url: c.url, affiliate_url: c.afiliado_url, title: c.titulo, image_url: c.imagem, price_current: c.preco, price_original: c.preco_de && c.preco_de > c.preco ? c.preco_de : null, perfil: "ofertas-maternas", source_channel: "garimpeira abastece", promo_meta: { garimpeira: { dia: hoje, abastecer: true, nota: c.nota, familia: c.familia, origem: c.origem, pros: c.pros.slice(0, 3) } } }),
    });
    const j = await r.json().catch(() => ({}));
    const ok = r.ok && !j.skipped;
    console.log(`${ok ? (j.deduped ? "já tinha" : "estoque ") : "FALHOU  "} [${c.nota}] ${R(c.preco)} · ${c.familia} · ${c.titulo.slice(0, 70)}${ok ? "" : " · " + JSON.stringify(j).slice(0, 120)}`);
    if (ok) { fam[c.familia] = (fam[c.familia] || 0) + 1; feitas.push(c); }
  }
  console.log(`ABASTECER SHOPEE ${hoje}: ${feitas.length} no estoque (candidatas shopee com nota >= 6: ${lista.length})`);
  process.exit(0);
}

// 4) escolher: no máximo 2 por família, misturando lojas
const N = +arg("--n", 12);
out.sort((a, b) => b.nota - a.nota);
const NOV = +arg("--novidades", Math.round(N * 0.3));
const porFam = {}, porLoja = {}, esc = [];
const fonte = (c) => c.novo || (c.origem.startsWith("em alta") ? "emalta" : c.origem.startsWith("busca") ? "busca" : "estoque");
const porFonte = {};
const escolher = (lista, limite, capFonte = 99) => { let k = 0; for (const c of lista) {
  if (k >= limite || esc.length >= N) break;
  if ((porFonte[fonte(c)] || 0) >= capFonte) continue;
  if ((porFam[c.familia] || 0) >= 2) continue;
  if ((porLoja[c.plataforma] || 0) >= Math.ceil(N * 0.5)) continue;
  if (c.contras.some((x) => /já (saiu|está)/.test(x))) continue;
  const igual = esc.findIndex((x) => parecido(x.titulo, c.titulo) >= 0.75);
  if (igual >= 0) { // mesmo produto em outra loja: fica o de nota maior, a não ser que este seja 15%+ mais barato
    const x = esc[igual];
    if (c.preco < x.preco * 0.85) { c.pros.push(`mais barato que na ${x.plataforma} (${R(x.preco)})`); porLoja[x.plataforma]--; porLoja[c.plataforma] = (porLoja[c.plataforma] || 0) + 1; esc[igual] = c; }
    continue;
  }
  porFam[c.familia] = (porFam[c.familia] || 0) + 1; porLoja[c.plataforma] = (porLoja[c.plataforma] || 0) + 1;
  esc.push(c); k++; porFonte[fonte(c)] = (porFonte[fonte(c)] || 0) + 1;
} };
for (const f of ["google", "concorrentes", "emalta"]) escolher(out.filter((c) => c.tipo === "novidade" && fonte(c) === f && c.nota >= 8), 1); // 1 de cada fonte de mercado
escolher(out.filter((c) => c.tipo === "novidade"), NOV - esc.length, 2);
escolher(out.filter((c) => c.tipo === "novidade"), NOV - esc.length);
escolher(out.filter((c) => c.tipo === "provado"), N - esc.length);
escolher(out, N - esc.length); // completa se faltar
esc.forEach((c, i) => (c.n = i + 1));

// lacunas: famílias fortes da equipe sem nenhum candidato decente
const lacunas = cerebro.familias.filter((f) => !FORA.has(f.familia) && (f.equipe?.vendas_semana || 0) >= 8 && !out.some((c) => c.familia === f.familia && c.nota > 6)).map((f) => f.familia);

fs.mkdirSync(SAIDA, { recursive: true });
const arq = new URL(`pauta-${hoje}.json`, SAIDA);
fs.writeFileSync(arq, JSON.stringify({ dia: hoje, prateleiras: { estoque: pool.length, em_alta: alta.length, google: nGoogle, concorrentes: nConc, candidatos: out.length }, lacunas, itens: esc, reserva: out.filter((c) => !esc.includes(c)).slice(0, 30), fontes_novas: out.filter((c) => c.novo && !esc.includes(c)).slice(0, 30) }, null, 1));
console.log(`PAUTA ${hoje} · estoque ${pool.length} · em alta ${alta.length} · google ${nGoogle} · concorrentes ${nConc} · candidatos com nota ${out.length}`);
for (const c of esc) console.log(`\n#${c.n} [${c.nota}] ${c.tipo === "novidade" ? "🆕 NOVIDADE " : ""}${c.plataforma.toUpperCase()} ${R(c.preco)} · ${c.titulo.slice(0, 80)}\n   de onde: ${c.origem}${c.campanhas.length ? " · vai também pra " + c.campanhas.join("/") : ""}\n   a favor: ${c.pros.join("; ")}${c.contras.length ? "\n   contra: " + c.contras.join("; ") : ""}`);
if (lacunas.length) console.log(`\nLACUNAS (família forte sem produto bom hoje): ${lacunas.join(" · ")}`);
console.log(`\nArquivo: ${decodeURIComponent(arq.pathname).replace(/^\//, "")}`);
