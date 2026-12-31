/**
 * Legenda no padrão do grupo As Ofertas Maternas (mapeado 05/Out em 337 posts reais).
 * Fonte única: o dispatcher (post de verdade) e o preview do painel usam as mesmas funções.
 *
 * Produto:  [OFERTAS DE FRALDAS 🚼 | chamada da equipe ("‼️TÁ BARATOOOO‼️") quando a oferta é boa]
 *           *✅ Título*  /  frase curta da IA (só sem chamada)
 *           *Por: R$X*  /  *(0,79 por unidade)*  /  > Custa R$Y
 *           _Exclusivo para Membros Prime_
 *           🏷️Utilize o cupom: *COD*
 *           ✔️Selecione a opção "programe e poupe" / ✔️Confira o desconto na tela de pagamento / ...
 *           🚚 Frete Grátis c/ Amazon PRIME
 *           🟠 AMAZON / Compre em: link
 * (31/Out: formato de texto da equipe, lido em 268 posts manuais 06–09/10: sem "(X% OFF)", sem aviso de cupom no
 *  post de produto, ✅ no nome, chamada em caixa alta em ~1 de cada 4, link na mesma linha.)
 * Cupom:    *🟡CUPOM LOJA 🟡*  +  🎟️ *COD* / regra  +  Resgate aqui 👇 link
 */

import { lojaDoLink, nomeDaLoja, corDaLoja } from "./loja";

export interface PromoMeta {
  prime_exclusive?: boolean;
  badge?: string | null;
  deal_end?: string | null;
  unit_price?: number | null; // preço por unidade (Amazon pricePerUnit) — só quando a unidade é "unidade"
  amazon_seller?: boolean; // vendido pela própria Amazon
  vendido_por?: string | null; // "✔️Selecione item vendido por X" (do post de origem)
  programe_poupe?: boolean;
  confira_pagamento?: boolean;
  adicione_n?: number | null;
  adicione_max?: number | null; // "Adicione de 3 até 5 unidades"
  adicione_so?: boolean; // "Adicione apenas 2 unidades" (28/12)
  cupom_tela?: string | null; // ML: 'Selecione o cupom de "25% OFF em Kimberly" na tela do produto' (28/12)
  leve?: { cheio: number } | null; // ML, posto na conferência: price_current já é o preço com o cupom da tela; cheio = o da página
  cupom_valor?: string | null; // "Destaque o cupom de R$ 3,30" (cupom de valor na página da Amazon)
  preco_cada?: boolean; // o post do canal diz "R$ X cada" (preço da condição, por unidade)
  montada?: { canal?: string; em?: string } | null;
  cupom_magalu?: { code: string; valor: number | null; pct: number | null; min: number; em?: string } | null; // 21/12: cupom dos canais ligado ao produto // 21/12: oferta montada do Promoçãozinha (sai em até 15 min)
  // coletores ML/Shopee (gatilhos de compra do próprio anúncio)
  rating?: number | null; // 4.9
  vendidos?: string | null; // "+100mil" / "+800"
  loja_oficial?: boolean;
  cupom_anuncio?: string | null; // ML: "20% OFF com Cupom"
  cupom_preco_final?: boolean; // ML: cupom_anuncio é o preço já com o cupom ("R$ 160"), não o desconto (24/12)
  cupom_a_mais?: boolean; // ML, lido na página: o desconto do cupom ainda sai do preço mostrado (24/12)
  // oferta exclusiva / antecipada (planilha da Amazon, comunidade Amazon, canal de afiliados do ML; 09/Nov)
  exclusiva?: { inicio?: string | null; fim?: string | null; preco_promo?: number | null; fonte?: string | null } | null;
  frete_gratis?: boolean;
  chega_amanha?: boolean;
  full?: boolean;
  // Fralda Barata: preço de hoje é o menor dos últimos 30 dias
  menor_30d?: boolean;
  // 26/11 (Bruno): nome curto em destaque + descritivo em itálico embaixo (gerado 1x pela IA e guardado na oferta)
  nome_curto?: string | null;
  detalhe?: string | null;
}

export interface CaptionOffer {
  title: string | null;
  affiliate_url?: string | null;
  url: string;
  ai_caption?: string | null;
  extra_text?: string | null;
  price_current?: number | null;
  price_original?: number | null;
  kind?: string | null;
  coupon_code?: string | null;
  coupon_meta?: { codes?: string[]; loja?: string; regra?: string } | null;
  promo_meta?: PromoMeta | null;
  platform?: string | null;
  discount_pct?: number | null;
  cupom_dia?: { code: string; regra: string; pct?: number | null } | null; // cupom geral do dia que vale pro preço (lib/cupom-do-dia); pct = Natura
}

// aviso de urgência sempre que o post leva cupom (gatilho do grupo)
export const AVISO_CUPOM = "⚠️ _Cupons podem encerrar a qualquer momento!_";

const LOJA: Record<string, string> = { shopee: "Shopee", ml: "Mercado Livre", amazon: "Amazon", magalu: "Magalu" };

// trava final: nenhum link/@ de canal do Telegram sai nos nossos grupos (10/Out — t.me/sddescontos quase foi pra legenda)
function semLinkDeCanal(t: string): string {
  return t
    .replace(/(?:https?:\/\/)?(?:t|telegram)\.me\/\S+/gi, "")
    .replace(/(^|\s)@[A-Za-z0-9_]{4,}/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function moneyBRL(v: number): string {
  return "R$ " + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
const num2 = (v: number) => Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** É fralda/lenço? (cabeçalho de fralda + cálculo por unidade) */
export function isFralda(title: string | null | undefined): boolean {
  return /\bfralda/i.test(title || "");
}
const isPorUnidade = (title: string | null | undefined) => /\bfralda|len[cç]os? umedecid|toalhas? umedecid/i.test(title || "");

/** Quantidade no título: "com 34", "36 unidades", "140 unid", "80 fraldas", "Kit 12 ... 140un" (pega a maior). */
export function qtyFromTitle(title: string | null | undefined): number | null {
  const t = title || "";
  const nums = [...t.matchAll(/(?:\bcom\s+(\d{2,4})\b|\b(\d{2,4})\s*(?:unidades|unid\.?|un\b|fraldas|folhas|len[cç]os))/gi)]
    .map((m) => +(m[1] || m[2]))
    .filter((n) => n >= 10 && n <= 2000);
  return nums.length ? Math.max(...nums) : null;
}

function unitLine(offer: CaptionOffer): string | null {
  if (!isPorUnidade(offer.title)) return null;
  // 24/12: na oferta montada o unit_price é o da loja SEM o desconto (dizia 2,00 por fralda; com o cupom era 1,50):
  // vale a conta do preço do post pela quantidade do título; sem quantidade, sem a linha.
  const u = offer.promo_meta?.montada ? null : offer.promo_meta?.unit_price;
  // pricePerUnit da Amazon às vezes vem por pacote/kit (30/Out: "311,60 por unidade") → só confia se for bem menor que o preço
  if (u && u > 0 && (!offer.price_current || u < offer.price_current / 5)) return `*(${num2(u)} por unidade)*`;
  const q = qtyFromTitle(offer.title);
  if (q && offer.price_current) return `*(${num2(offer.price_current / q)} por unidade)*`;
  return null;
}

function priceBlock(offer: CaptionOffer): string {
  const a = offer.price_current;
  if (a == null) return "";
  const o0 = offer.price_original;
  // % sempre dos preços mostrados (o % guardado podia ficar velho ou vir de outra base)
  const pct = o0 && o0 > a ? Math.round((1 - a / o0) * 100) : 0;
  // trava: acima de 80% quase sempre é preço "de" errado/inflado → mostra só o preço (Bruno 10/Out)
  const confiavel = pct > 0 && pct <= 80;
  const lines = [`*Por: ${moneyBRL(a)}*`];
  const u = unitLine(offer);
  if (u) lines.push(u);
  if (confiavel) lines.push(`> Custa ${moneyBRL(o0!)}`);
  return lines.join("\n");
}

function couponLine(offer: CaptionOffer): string | null {
  const codes = offer.coupon_meta?.codes?.length ? offer.coupon_meta.codes : offer.coupon_code ? [offer.coupon_code] : [];
  if (!codes.length && offer.cupom_dia) return `🏷️Utilize o cupom: *${offer.cupom_dia.code}*\n_(${offer.cupom_dia.regra})_`;
  if (!codes.length) return null;
  return `🏷️Utilize o cupom: ${codes.map((c) => `*${c}*`).join(" ou ")}`;
}

const linhaQuantidade = (p: PromoMeta): string | null =>
  p.adicione_max && p.adicione_max > 1 ? `✔️Adicione de ${p.adicione_n} a ${p.adicione_max} unidades`
    : p.adicione_n && p.adicione_n > 1 ? (p.adicione_so ? `✔️Adicione só ${p.adicione_n} unidades` : `✔️Adicione ${p.adicione_n} ou mais unidades`) : null;

function instructionLines(offer: CaptionOffer): string[] {
  const p = offer.promo_meta || {};
  const out: string[] = [];
  if (p.programe_poupe) out.push(`✔️Selecione a opção "programe e poupe"`);
  if (p.cupom_anuncio) out.push(`✔️Ative o cupom de ${p.cupom_anuncio.replace(/\s*com cupom/i, "")} no anúncio`);
  if (p.vendido_por) out.push(`✔️Selecione item vendido por ${p.vendido_por}.`);
  if (p.cupom_valor) out.push(`✔️Marque o cupom de ${p.cupom_valor} na página do produto`);
  const q = linhaQuantidade(p);
  if (q) out.push(q);
  if (p.programe_poupe || p.confira_pagamento) out.push(`✔️Confira o desconto na tela de pagamento`);
  return out;
}

function provaSocial(offer: CaptionOffer): string | null {
  const p = offer.promo_meta || {};
  const bits: string[] = [];
  // nota (⭐) fora da legenda — pedido do Bruno 10/Out
  // quantidade de vendidos fora da legenda — pedido do Bruno 12/Out
  if (p.loja_oficial) bits.push("Loja oficial");
  return bits.length ? bits.join(" · ") : null;
}

function freteLine(offer: CaptionOffer): string | null {
  if (offer.platform !== "amazon") {
    const p = offer.promo_meta || {};
    const bits = [p.frete_gratis && "Frete grátis", p.chega_amanha && "Chega amanhã", p.full && "FULL"].filter(Boolean);
    return bits.length ? `🚚 ${bits.join(" · ")}` : null;
  }
  return offer.promo_meta?.amazon_seller === false
    ? `🚚 Frete c/ condição especial Amazon PRIME`
    : `🚚 Frete Grátis c/ Amazon PRIME`;
}

// extra_text antigo do leitor Telegram ("🏷️ Use o cupom: *X*") — agora o cupom sai do coupon_code
const isLegacyCouponExtra = (s: string) => /^🏷️\s*Use o cupom/i.test(s.trim());

// chamadas usadas pela equipe no topo do post (268 posts manuais 06–09/10)
const CHAMADAS = [
  "‼️TÁ BARATOOOO‼️", "🔥BAIXOUUUU🔥", "💥OFERTA RELÂMPAGO💥", "📣 PRECINHOOOO📣", "🚨 CORREEEE!! 🚨",
  "ESSE PREÇO ESTÁ IMPERDÍVEEEL 🚨", "🌟OFERTA DO DIA🌟", "🔥MUUUUITO BARATOOOOOO🔥", "💥SUPER DICA💥",
  "‼️CHO-CA-DA com esse preço😱🔥‼️",
];
// 26/11 (Bruno: "fazer estoque" só pra produto de uso diário e reposição, tipo fralda, lenço, shampoo; nunca almofada
// de amamentação). Chamada de estoque entra só quando o produto é de reposição.
const CHAMADAS_ESTOQUE = ["🔥 Valor pra Fazer ESTOQUEEEEE 😱🏃🏻‼️", "🛒 HORA DE ESTOCAR 🛒"];
export const REPOSICAO = /(?<![a-zà-ú])(fraldas?|len[cç]os?|toalhas? umedecidas?|shampoo|xampu|condicionador|sabonete|sab[aã]o|amaciante|detergente|lava[- ]lou[cç]as|desinfetante|alvejante|limpador|multiuso|papel (higi[eê]nico|toalha)|guardanapo|algod[aã]o|cotonetes?|hastes? flex[ií]veis|pomada|creme (de|para) assaduras?|bepantol|hipogl[oó]s|desodorante|creme dental|pasta de dente|enxaguante|fio dental|absorventes?|protetor(es)? de seios?|f[oó]rmula infantil|leite (em p[oó]|infantil)|composto l[aá]cteo|papinha|hidratante|[oó]leo corporal|talco|repelente|protetor solar|sacos? de lixo|filme pvc|papel alum[ií]nio|caf[eé]|c[aá]psulas?|soro fisiol[oó]gico|vitaminas?|suplementos?)(?![a-zà-ú])/i;
const ehReposicao = (t: string | null | undefined) => REPOSICAO.test(t || "");
// 26/11 (Bruno): aviso de urgência no fim do post, abaixo do link (frases variando)
const AVISOS_FIM = [
  "⚠️ _Essa promo pode acabar a qualquer momento!_",
  "‼️ _Garanta agora antes que o preço mude!_",
  "⏳ _Essa oportunidade pode não estar disponível daqui a pouco!_",
  "🏃‍♀️ _Corre, que preço bom assim some rápido!_",
  "⚠️ _Promoção por tempo limitado, aproveita enquanto dá!_",
];
const hash = (t: string) => [...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** Chamada em caixa alta quando a oferta é boa (desconto ≥25%, menor preço 30d ou cupom), como a equipe fazia. */
function chamada(offer: CaptionOffer): string | null {
  const a = offer.price_current, o = offer.price_original;
  const pct = a && o && o > a ? (1 - a / o) * 100 : 0;
  const boa = (pct >= 25 && pct <= 80) || !!offer.promo_meta?.menor_30d || !!offer.coupon_code || !!offer.coupon_meta?.codes?.length || !!offer.cupom_dia;
  if (!boa) return null;
  const lista = ehReposicao(offer.title) ? [...CHAMADAS, ...CHAMADAS_ESTOQUE] : CHAMADAS;
  return lista[hash((offer.title || "") + (offer.price_current ?? "")) % lista.length];
}

// 09/Nov (Bruno: "postadas rápidas e com uma chamada mais agressiva: OFERTA ANTECIPADA, OFERTA EXCLUSIVA,
// VOCÊ VAI VER AQUI PRIMEIRO"). "Antecipada" só nas 3 primeiras horas da janela da oferta; depois, exclusiva.
const CHAMADAS_EXCLUSIVA = ["‼️OFERTA EXCLUSIVA‼️", "👀 VOCÊ VÊ AQUI PRIMEIRO 👀", "🔐 OFERTA EXCLUSIVA DO GRUPO 🔐"];
const ANTECIPADA_MS = 3 * 3600_000;
export function chamadaExclusiva(offer: CaptionOffer, agora = Date.now()): string | null {
  const ex = offer.promo_meta?.exclusiva;
  if (!ex) return null;
  const ini = ex.inicio ? new Date(ex.inicio).getTime() : NaN;
  if (Number.isFinite(ini) && agora - ini >= 0 && agora - ini < ANTECIPADA_MS) return "🚨 OFERTA ANTECIPADA 🚨";
  return CHAMADAS_EXCLUSIVA[hash((offer.title || "") + (offer.price_current ?? "")) % CHAMADAS_EXCLUSIVA.length];
}
/** "⏳ Válida até 30/11" (fim da janela em BRT), só quando a oferta tem prazo. */
function linhaPrazo(offer: CaptionOffer): string | null {
  const fim = offer.promo_meta?.exclusiva?.fim;
  if (!fim) return null;
  const t = new Date(fim).getTime();
  if (!Number.isFinite(t)) return null;
  const b = new Date(t - 3 * 3600_000);
  return `⏳ _Válida até ${String(b.getUTCDate()).padStart(2, "0")}/${String(b.getUTCMonth() + 1).padStart(2, "0")}_`;
}

/**
 * Corpo do post de PRODUTO (estilo maternidade). `creative` = 2 linhas da IA (ou null).
 * Fralda usa o cabeçalho do grupo no lugar das linhas da IA.
 */
export function buildMaternityCaptionV1(offer: CaptionOffer, creative: string | null): string {
  // 22/Out (Bruno: "retornar o que estava funcionando"): no formato da operação manual, o post ABRE com o
  // produto e o preço; da IA fica só a frase de benefício (2ª linha) logo abaixo do nome. Era: frase de
  // gancho da IA em cima + nome depois.
  // 31/Out (Bruno: "adequar o formato de texto" ao da equipe): chamada em caixa alta no topo quando a oferta é
  // boa, ✅ no nome, preço "*Por: R$X*" sem %, frase da IA só quando curta e sem chamada.
  const parts: string[] = [];
  const fralda = isFralda(offer.title);
  const chEx = chamadaExclusiva(offer);
  const ch = chEx ?? (fralda ? null : chamada(offer));
  if (chEx) parts.push(chEx);
  else if (fralda) parts.push("OFERTAS DE FRALDAS 🚼");
  else if (ch) parts.push(ch);
  // 26/11 (Bruno): nome curto em negrito e o técnico (modelo, tamanho, quantidade) em itálico embaixo
  const nomeCurto = offer.promo_meta?.nome_curto?.trim();
  const detalhe = offer.promo_meta?.detalhe?.trim();
  if (nomeCurto) parts.push(`*✅ ${nomeCurto}*${detalhe ? `\n_${detalhe}_` : ""}`);
  else if (offer.title) parts.push(`*✅ ${offer.title.trim()}*`);
  const linhasIa = (creative || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const frase = linhasIa.length >= 2 ? linhasIa.slice(1).join(" ") : "";
  const fraseOk = frase && frase.length <= 90 && (ehReposicao(offer.title) || !/estoc|estoqu/i.test(frase));
  if (!fralda && !ch && fraseOk) parts.push(frase);
  const pb = priceBlock(offer);
  if (pb) parts.push(offer.promo_meta?.menor_30d ? `${pb}\n📉 _Menor preço dos últimos 30 dias_` : pb);
  const prazo = linhaPrazo(offer);
  if (prazo) parts.push(prazo);
  const ps = provaSocial(offer);
  if (ps) parts.push(ps);
  if (offer.promo_meta?.prime_exclusive) parts.push(`_Exclusivo para Membros Prime_`);
  const cl = couponLine(offer);
  if (cl) parts.push(cl);
  const ins = instructionLines(offer);
  if (ins.length) parts.push(ins.join("\n"));
  const fr = freteLine(offer);
  if (fr) parts.push(fr);
  // aviso "cupons podem encerrar" fica só no post de CUPOM (a equipe não usava em produto; saía em 56% dos posts)
  if (offer.extra_text?.trim() && !isLegacyCouponExtra(offer.extra_text)) parts.push(offer.extra_text.trim());
  // 01/12 (Bruno): linha do link vira "🟠 AMAZON" + "Compre em: link" (loja nova = ⚪; sem loja = só "Compre em:")
  const link = offer.affiliate_url || offer.url;
  const lj = lojaDoLink(link, offer.platform, offer.url);
  parts.push(`${lj ? `${corDaLoja(lj)} ${nomeDaLoja(lj)}\n` : ""}Compre em: ${link}`);
  parts.push(AVISOS_FIM[hash((offer.title || "") + "fim") % AVISOS_FIM.length]);
  return semLinkDeCanal(parts.join("\n\n"));
}

// ===================== 16/Dez: legenda IGUAL à da equipe, loja por loja =====================
// Bruno (16/12): "pode produzir e começar a postar do jeito que você mapeou". Mapa: 3.026 posts da equipe no grupo #1
// (04/08 a 09/10) x 2.005 do robô. Equipe: 4 a 6 blocos, sem ✅ fixo, sem linha da loja colorida, sem aviso no fim;
// chamada ligada ao produto (fralda, enxoval, brincadeira, limpeza) ou euforia só quando o preço é bom; Amazon com
// "programe e poupe" (49%); ML com cupom; Natura com cupom da consultoria (82%); Magalu com "retire na loja" (64%).
// Volta ao modelo anterior = trocar o corpo de buildMaternityCaption por buildMaternityCaptionV1.
const CH_EUFORIA = ["💥SUPER DICA💥", "💥OFERTA RELÂMPAGO💥", "💥BAIXOOOOOU💥", "‼️BARATOOOOO‼️", "📣 PRECINHOOOO📣",
  "BAIXOUUUU! 🤩 ESSA É 🔝", "TÁ MUITO BARATOOOO! 🔝", "‼️OLHA ESSE PRECINHOOOO‼️", "🔥OFERTA RELÂMPAGO🔥", "🚨BAIXOUUUU MUITO🚨"];
const FAM_CHAMADA: [RegExp, string][] = [
  [/\bfralda/i, "OFERTAS DE FRALDAS 🚼"],
  [/brinquedo|chocalho|mordedor|tapete de atividade|m[oó]bile|pel[uú]cia|livr(o|inho)|blocos de montar|andador|cubo did|carrinhos?\b.*(in[eé]rcia|fric[cç][aã]o|ve[ií]culos|constru[cç][aã]o|resgate|controle remoto|hot wheels)/i, "🥳HORA DA BRINCADEIRA🥳"],
  [/sab[aã]o (l[ií]quido|em p[oó])|amaciante|lava[- ]roupas|tira[- ]manchas/i, "‼️MAMÃES QUE QUEREM PRATICIDADE NA HORA DA LIMPEZA‼️"],
  [/ber[cç]o|carrinho|beb[eê] conforto|mois[eé]s|kit ber[cç]o|colch[aã]o|bolsa maternidade|mala maternidade|cadeirinha para (auto|carro)|body|mij[aã]o|macac[aã]o/i, "‼️PARA OS PAPAIS QUE ESTÃO ORGANIZANDO O ENXOVAL🤰❣️"],
];
function chamadaEquipe(offer: CaptionOffer): string | null {
  const ex = chamadaExclusiva(offer);
  if (ex) return ex;
  const t = offer.title || "";
  // 30/12: cadeirinha que começa em 9 kg ou mais (ex.: 15 a 36 kg) é de criança maior, não de enxoval
  const pesoMin = /cadeirinha|assento/i.test(t) ? Number((t.match(/(\d+)\s*(?:kg)?\s*(?:-|a|à|até)\s*\d+\s*kg/i) || [])[1] || 0) : 0;
  for (const [re, ch] of FAM_CHAMADA) if (re.test(t) && !(pesoMin >= 9 && ch.includes("ENXOVAL"))) return ch;
  if (offer.promo_meta?.menor_30d) return "MENOR PREÇO🤩";
  const a = offer.price_current, o = offer.price_original;
  const pct = a && o && o > a ? (1 - a / o) * 100 : 0;
  const boa = (pct >= 25 && pct <= 80) || !!offer.coupon_code || !!offer.coupon_meta?.codes?.length || !!offer.cupom_dia;
  return boa ? CH_EUFORIA[hash(t + (a ?? "")) % CH_EUFORIA.length] : null;
}
function nomeEquipe(offer: CaptionOffer): string {
  const n = offer.promo_meta?.nome_curto?.trim(), d = offer.promo_meta?.detalhe?.trim();
  if (n && d && (n + " " + d).length <= 80) return n + " " + d;
  if (n && d) {
    // 30/12: detalhe comprido sumia inteiro e levava junto peso, tamanho, idade e quantidade (cadeirinha 15-36kg,
    // sutiã 48, kit 30 un). Agora ficam os pedaços com número ou tamanho que couberem em 80 letras.
    let nome = n;
    for (const p of d.split(/,\s+|;\s*|\.\s+|\s+-\s+/).map((x) => x.trim()))
      if (/\d|\btamanho\b/i.test(p) && (nome + ", " + p).length <= 80) nome += (nome === n ? " " : ", ") + p;
    return nome;
  }
  return n || (offer.title || "").trim();
}
function deConfiavel(offer: CaptionOffer, minPct = 0): number | null {
  const a = offer.price_current, o = offer.price_original;
  if (!a || !o || o <= a) return null;
  const pct = (1 - a / o) * 100;
  return pct > minPct && pct <= 80 ? o : null;
}
const codigosCupom = (offer: CaptionOffer): string[] =>
  offer.coupon_meta?.codes?.length ? offer.coupon_meta.codes : offer.coupon_code ? [offer.coupon_code] : offer.cupom_dia ? [offer.cupom_dia.code] : [];
const retiraNaLoja = (offer: CaptionOffer) => {
  const u = offer.url || "";
  const s = (u.match(/[?&]seller_id=([^&#]+)/) || [])[1];
  return !s || s === "magazineluiza";
};

// 31/12 (Bruno: "da ok na ofertas"): a IA não promete segurança ("Diversão segura na água", boia flamingo de 30/12).
// Frase que promete é descartada e o post sai sem ela; o pedido à IA também proíbe (REGRA_SEM_PROMESSA).
const PROMETE_SEGURANCA = /\bsegur(?:[oa]s?|an[cç]a|amente|[ií]ssim[oa]s?)\b|\bprotegid[oa]s?\b|sem (?:nenhum )?(?:risco|perigo|preocupa|susto|acidente)|livre de (?:risco|perigo|acidente)|(?:evita|previne|contra) (?:quedas?|acidentes?|afogamento|sufocamento)|antiafogamento|pode (?:deixar|ficar) tranquil/i;
export const prometeSeguranca = (t: string) => PROMETE_SEGURANCA.test(t);
export const REGRA_SEM_PROMESSA = "REGRA OBRIGATÓRIA: não prometa segurança nem proteção (nada de seguro, segurança, protegido, sem risco, evita acidentes, pode ficar tranquila) e não invente capacidade, idade ou uso que não esteja no nome do produto.";

export function buildMaternityCaption(offer: CaptionOffer, creative: string | null): string {
  const link = offer.affiliate_url || offer.url;
  const lj = lojaDoLink(link, offer.platform, offer.url) || offer.platform || "";
  const ch = chamadaEquipe(offer);
  const nome = nomeEquipe(offer);
  const fralda = isFralda(offer.title);
  const linhasIa = (creative || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const frase0 = linhasIa.length >= 2 ? linhasIa.slice(1).join(" ") : "";
  const frase = frase0 && frase0.length <= 90 && !prometeSeguranca(frase0) && (ehReposicao(offer.title) || !/estoc|estoqu/i.test(frase0)) ? frase0 : "";
  const a = offer.price_current;
  const parts: string[] = [];
  if (ch) parts.push(ch);
  const cods = codigosCupom(offer);
  const prazo = linhaPrazo(offer);

  if (lj === "natura") {
    parts.push(`*🔥${nome}🔥*`);
    const p: string[] = [];
    if (a != null) p.push(`*Por R$ ${num2(a)}*`);
    if (cods.length) p.push(`🎟️Utilize o cupom: ${cods.map((c) => `*${c}*`).join(" ou ")}`);
    // 21/12 noite: preço já com o cupom do mês, como os canais mostram (só quando o anúncio do cupom diz o %)
    const pctN = offer.cupom_dia?.pct;
    if (pctN && a != null && cods.length === 1 && cods[0] === offer.cupom_dia?.code) p.push(`*Com o cupom sai por R$ ${num2(a * (1 - pctN / 100))}*`);
    parts.push(p.join("\n"));
    const de = deConfiavel(offer);
    if (de) parts.push(`> Custa R$ ${num2(de)}`);
    if (prazo) parts.push(prazo);
    parts.push(`NATURA\nCompre em: ${link}`);
    return semLinkDeCanal(parts.join("\n\n"));
  }

  parts.push(`*${nome}*`);
  if (frase && !fralda && (lj !== "amazon" || !ehReposicao(offer.title))) parts.push(frase);

  if (lj === "amazon") {
    const p: string[] = [];
    if (a != null) p.push(`*Por: R$ ${num2(a)}${offer.promo_meta?.preco_cada ? " cada" : ""}*`);
    const u = unitLine(offer);
    if (u) p.push(u);
    parts.push(p.join("\n"));
    const de = deConfiavel(offer, 25);
    if (de) parts.push(`> Custa R$ ${num2(de)}`);
    if (prazo) parts.push(prazo);
    if (offer.promo_meta?.prime_exclusive) parts.push(`_Exclusivo para Membros Prime_`);
    if (cods.length) parts.push(`🏷️Utilize o cupom: ${cods.map((c) => `*${c}*`).join(" ou ")}`);
    const pm = offer.promo_meta || {};
    const pp = pm.programe_poupe || (/\bfralda|len[cç]os? umedecid/i.test(offer.title || "") && pm.amazon_seller !== false);
    const ins = instructionLines({ ...offer, promo_meta: { ...pm, programe_poupe: !!pp } });
    if (ins.length) parts.push(ins.join("\n"));
    const fr = freteLine(offer);
    if (fr) parts.push(fr);
    parts.push(`Link 🔗 ${link}`);
    return semLinkDeCanal(parts.join("\n\n"));
  }

  if (lj === "ml") {
    const p: string[] = [];
    const pm = offer.promo_meta || {};
    const qtd = linhaQuantidade(pm);
    if (pm.leve && a != null) {
      // 28/12 (Bruno: "manda ver"): preço levando a quantidade certa com o cupom da tela, com o passo a passo e o preço cheio
      p.push(`*Por R$ ${num2(a)}${(pm.adicione_n ?? 1) > 1 ? " cada" : ""}*`);
      const u = unitLine(offer);
      if (u) p.push(u);
      parts.push(p.join("\n"));
      parts.push(`> R$ ${num2(pm.leve.cheio)} sem o cupom`);
      const passos = qtd ? [qtd] : [];
      passos.push(pm.cupom_tela ? `✔️Selecione o cupom de "${pm.cupom_tela}" na tela do produto ou no carrinho` : "✔️Ative o cupom no anúncio");
      if (pm.vendido_por) passos.push(`✔️Selecione item vendido por ${pm.vendido_por}`);
      parts.push(passos.join("\n"));
      if (prazo) parts.push(prazo);
      parts.push(`Link 🔗 ${link}`);
      return semLinkDeCanal(parts.join("\n\n"));
    }
    if (a != null) p.push(`*Por R$ ${num2(a)}${cods.length && qtd && pm.preco_cada ? " cada" : ""}*`);
    if (cods.length) p.push(`🏷️ Utilize o cupom: ${cods.map((c) => `*${c}*`).join(" ou ")}`);
    else if (offer.promo_meta?.cupom_anuncio && offer.promo_meta.cupom_a_mais != null) p.push(offer.promo_meta.cupom_preco_final ? `🏷️ Ative o cupom no anúncio: sai por ${offer.promo_meta.cupom_anuncio}` : offer.promo_meta.cupom_a_mais ? `🏷️ Ative o cupom no anúncio: mais ${offer.promo_meta.cupom_anuncio}` : `🏷️ Preço já com o cupom de ${offer.promo_meta.cupom_anuncio}: ative no anúncio`);
    else if (offer.promo_meta?.cupom_anuncio) p.push(`🏷️ Ative o cupom de ${offer.promo_meta.cupom_anuncio.replace(/\s*com cupom/i, "")} no anúncio`);
    if (cods.length && qtd) p.push(qtd);
    parts.push(p.join("\n"));
    const de = deConfiavel(offer);
    if (de) parts.push(`> Custa R$ ${num2(de)}`);
    if (prazo) parts.push(prazo);
    parts.push(`Link 🔗 ${link}`);
    return semLinkDeCanal(parts.join("\n\n"));
  }

  if (lj === "magalu") {
    const de = deConfiavel(offer);
    if (de) parts.push(`> De R$ ${num2(de)}`);
    if (a != null) parts.push(`*Por R$ ${num2(a)}*`);
    // 21/12 noite: cupom dos canais ligado ao produto (auto-enqueue magaluComCupom)
    const cm = offer.promo_meta?.cupom_magalu;
    if (cm?.code) {
      const final = a != null ? (cm.valor ? a - cm.valor : cm.pct ? a * (1 - cm.pct / 100) : null) : null;
      parts.push(`🏷️Utilize o cupom: *${cm.code}*` + (final != null && final > 0 ? `\n*Com o cupom sai por R$ ${num2(final)}*` : "") + `\n_(compras acima de R$ ${num2(cm.min)})_`);
    } else if (cods.length) parts.push(`🏷️Utilize o cupom: ${cods.map((c) => `*${c}*`).join(" ou ")}`);
    if (retiraNaLoja(offer)) parts.push("📦Retire na loja e não pague frete (Consulte a disponibilidade na sua região)");
    if (prazo) parts.push(prazo);
    parts.push(`Compre aqui: ${link}`);
    return semLinkDeCanal(parts.join("\n\n"));
  }

  // Shopee e demais lojas: nome, frase, preço e link (1 em cada 3 posts da equipe era só isso)
  const p: string[] = [];
  if (a != null) p.push(`*Por: R$ ${num2(a)}*`);
  const u = unitLine(offer);
  if (u) p.push(u);
  if (p.length) parts.push(p.join("\n"));
  const de = deConfiavel(offer);
  if (de) parts.push(`Custa: R$ ${num2(de)}`);
  if (cods.length) parts.push(`🏷️Utilize o cupom: ${cods.map((c) => `*${c}*`).join(" ou ")}`);
  if (prazo) parts.push(prazo);
  parts.push(`Compre aqui: ${link}`);
  return semLinkDeCanal(parts.join("\n\n"));
}

/** Item da lista de cupons da página de Cupons do ML (coletor ml_cupons.js, 26/Out). */
export interface CupomLista { titulo: string; detalhe?: string | null; codigo?: string | null; aviso?: string | null }

/**
 * Post com VÁRIOS cupons do dia (página de Cupons do ML): a pessoa ativa no app e compra pelo nosso link.
 * Cupom "Aplicar" não tem código (ativa com 1 toque na página de Cupons); o de código aparece com o código.
 */
function buildCouponListCaption(offer: CaptionOffer, lista: CupomLista[]): string {
  const loja = LOJA[offer.coupon_meta?.loja || offer.platform || ""] || "";
  const parts: string[] = [`*🟡CUPONS ${loja.toUpperCase()} DE HOJE 🟡*`];
  parts.push(lista.map((c) => {
    // título às vezes já traz o código ("25% OFF GARANTAMEUDESCONTO com o código GARANTAMEUDESCONTO", 30/Out)
    const tit = c.codigo ? c.titulo.split(c.codigo).join("").replace(/\s{2,}/g, " ").trim() : c.titulo.trim();
    const linhas = [c.codigo ? `🏷️ *${tit}* com o código *${c.codigo}*` : `🎟️ *${tit}*`];
    const det = [c.detalhe, c.aviso ? `⏰ ${c.aviso.toLowerCase().replace(/!$/, "")}` : null].filter(Boolean).join(" · ");
    if (det) linhas.push(`_${det}_`);
    return linhas.join("\n");
  }).join("\n\n"));
  parts.push(AVISO_CUPOM);
  parts.push(`👉 Ative em *Cupons* no app do ${loja || "app"} e compre pelo nosso link 👇\n${offer.affiliate_url || offer.url}`);
  return semLinkDeCanal(parts.join("\n\n"));
}

/** Regra do cupom em 1 linha ("15% OFF acima de R$ 79, limitado a R$ 60"), sem o código. */
export function regraDoCupom(offer: CaptionOffer): string {
  const codes = offer.coupon_meta?.codes?.length ? offer.coupon_meta.codes : offer.coupon_code ? [offer.coupon_code] : [];
  return (offer.coupon_meta?.regra || offer.extra_text || "")
    .split("\n").map((l) => l.replace(/[🎟📍✅🔥💥🏷️]/gu, "").trim()).filter(Boolean)
    .map((l) => codes.reduce((acc, c) => acc.replace(new RegExp(`[:\\s-]*\\b${c}\\b`, "g"), ""), l).trim())
    .filter((l) => l && !/^cupom\b/i.test(l) && /\d/.test(l))[0] ?? "";
}

/**
 * Regra de UM código quando o post do canal traz vários. 23/12: a lista das 13h saiu com AQUITEMCUPOM22 "25% OFF"
 * (era 22%), porque todos os códigos levavam a 1ª regra do post. Ordem: linha que cita o código; posição, quando há
 * uma regra por código; regra única. Sem certeza, vazio (sai só o código, nunca a regra de outro).
 */
export function regraDoCodigo(offer: CaptionOffer, code: string): string {
  const codes = (offer.coupon_meta?.codes?.length ? offer.coupon_meta.codes : offer.coupon_code ? [offer.coupon_code] : []).map((c) => c.toUpperCase());
  const alvo = code.toUpperCase();
  const linhas = (offer.coupon_meta?.regra || offer.extra_text || "").split("\n").filter((l) => /\d\s*%|R\$\s*\d/i.test(l));
  const limpa = (l: string) => regraDoCupom({ ...offer, coupon_code: alvo, coupon_meta: { ...(offer.coupon_meta ?? {}), codes: [alvo], regra: l } } as CaptionOffer);
  const propria = linhas.find((l) => new RegExp(`\\b${alvo}\\b`, "i").test(l));
  if (propria) return limpa(propria);
  if (linhas.length === codes.length && codes.includes(alvo)) return limpa(linhas[codes.indexOf(alvo)]);
  const unicas = [...new Set(linhas.map(limpa).filter(Boolean))];
  return unicas.length === 1 ? unicas[0] : "";
}

/** Post de CUPOM (sem IA), no formato do grupo. */
export function buildCouponCaption(offer: CaptionOffer): string {
  const lista = (offer.coupon_meta as { lista?: CupomLista[] } | null | undefined)?.lista;
  if (Array.isArray(lista) && lista.length) return buildCouponListCaption(offer, lista);
  // 21/12 (Bruno: "vamos disparar esses avisos de cupons como a equipe fazia?"): lista de códigos dos canais, cada um
  // com a regra e o link próprio ("Na lista:"), o modelo principal da equipe (283 de 450 avisos de cupom do ML)
  const cm = offer.coupon_meta as { codes?: string[]; regras?: string[]; links?: string[]; loja?: string } | null | undefined;
  if (cm?.links?.length && cm.codes?.length === cm.links.length) {
    const lj = LOJA[cm.loja || offer.platform || ""] || "";
    // link igual pra todos (página de ofertas da conta): sai 1 vez no fim. 23/12: é o link do post (já curto e com a
    // etiqueta da campanha), não o de cm.links; com o longo a WAHA recusou a lista das 9h em 191 de 193 grupos
    const umLink = new Set(cm.links).size === 1;
    return semLinkDeCanal([`*🟡CUPOM ${lj.toUpperCase()} 🟡*`,
      cm.codes.map((c, i) => [`🎟️ *${c}*`, cm.regras?.[i], umLink ? null : `Na lista: ${cm.links![i]}`].filter(Boolean).join("\n")).join("\n\n"),
      AVISO_CUPOM, umLink ? `👉 Aplique o cupom no pagamento e compre pelo nosso link:\n${offer.affiliate_url || cm.links[0]}` : null].filter(Boolean).join("\n\n"));
  }
  const loja = LOJA[offer.coupon_meta?.loja || offer.platform || ""] || "";
  const codes = offer.coupon_meta?.codes?.length ? offer.coupon_meta.codes : offer.coupon_code ? [offer.coupon_code] : [];
  const regras = (offer.coupon_meta?.regra || offer.extra_text || "")
    .split("\n").map((l) => l.replace(/[🎟📍✅🔥💥🏷️]/gu, "").trim()).filter(Boolean)
    // tira o código de dentro da regra ("R$15 OFF em R$89: C0RR1D41010")
    .map((l) => codes.reduce((acc, c) => acc.replace(new RegExp(`[:\\s-]*\\b${c}\\b`, "g"), ""), l).trim())
    .filter(Boolean);
  const parts: string[] = [`*🟡CUPOM ${loja.toUpperCase()} 🟡*`];
  if (codes.length && regras.length === codes.length) {
    parts.push(codes.map((c, i) => `🎟️ *${c}*\n${regras[i]}`).join("\n\n"));
  } else {
    if (codes.length) parts.push(codes.map((c) => `🎟️ *${c}*`).join("\n"));
    if (regras.length) parts.push(regras.join("\n"));
  }
  parts.push(AVISO_CUPOM);
  parts.push(`Resgate aqui 👇\n${offer.affiliate_url || offer.url}`);
  return semLinkDeCanal(parts.join("\n\n"));
}

/**
 * Preview no painel (bate 100% com o post quando `ai_caption` está preenchido).
 * Sem legenda salva, mostra um marcador no lugar das 2 linhas da IA.
 */
export function buildCaptionPreview(offer: CaptionOffer): { text: string; usedFallback: boolean } {
  if (offer.kind === "cupom") return { text: buildCouponCaption(offer), usedFallback: false };
  const creativeRaw = offer.ai_caption?.trim() || "";
  const usedFallback = !creativeRaw && !isFralda(offer.title);
  return { text: buildMaternityCaption(offer, creativeRaw || "✍️ (2 linhas da IA na hora do post)"), usedFallback };
}
