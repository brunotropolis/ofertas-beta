/**
 * Auto-enqueue (trickle) — mantém a fila abastecida sozinha.
 *
 * Pra cada campanha com auto_enqueue=true e ativa:
 *   1. Respeita a janela de horário (auto_window_start/end, em BRT).
 *   2. Conta quantas ofertas AUTOMÁTICAS já foram publicadas hoje (BRT) pra
 *      essa campanha (queue publicada com created_by NULL = auto; manual tem
 *      created_by preenchido e NÃO conta no teto).
 *   3. Se já bateu o teto do dia (auto_daily_cap) → não enfileira.
 *   4. Se já tem 1 item automático pendente na fila → espera o dispatcher drenar
 *      (o timer da campanha é quem espaça os posts).
 *   5. Senão, escolhe pelas METAS do dia (escolherOfertas: fralda 35%, Amazon 45%,
 *      @promocaozinha primeiro, coletores de reserva) e enfileira nessa campanha. O dispatcher posta no próximo tick
 *      que estiver "due" pelo timer.
 *
 * Manual e automático dividem a mesma fila e o mesmo timer — é um único fluxo de
 * postagem; o teto só limita o quanto o sistema posta por conta própria.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { escolherPorCategoria, codigoComRegra, codigoDaPagina, type Categoria } from "@/lib/auto-categorias";
import { regraDoCodigo, qtyFromTitle } from "@/lib/caption";
import { codigosDeCategoria } from "@/lib/cupom-do-dia";
import { tetoDoDia } from "@/lib/fim-de-semana";
import { usaRotina, lojaRotina, lojasAtrasadas, inicioDaHora, totalDoDia, janelaRotina, horaBrt, lojasDaProximaHora, MAGALU_SO_CUPOM, contaNaHora, type LojaRotina } from "@/lib/rotina";
import { mesmoProduto } from "@/lib/mesmo-produto";
import { comPlantao, emPausaPlantao, plantaoHoje } from "@/lib/plantao";
import { caminhoDaUrl, pedirLeituraMagalu } from "@/lib/magalu";
import { foraDoPerfil, SINAL_BEBE, MARCA_BOA, EQUIP, ALIMENTA, CASA, BELEZA, catDe } from "@/lib/regras-perfil";
import { carregarBloqueios, motivoBloqueio } from "@/lib/bloqueados";
import { lerRegras, categoriaDe, palavraQueCasou, temMarca, foraDasRegras, grupoLoja, type RegrasCampanha, type CategoriaRegra } from "@/lib/regras-campanha";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = SupabaseClient<any>;

interface AutoCampaign {
  id: string;
  name: string;
  perfil_id: string | null;
  auto_daily_cap: number;
  auto_window_start: number;
  auto_window_end: number;
  auto_buffer: number;
  categoria?: Categoria | null;
  niche?: string | null;
  regras?: unknown;
}

export interface AutoEnqueueResult {
  campaigns_checked: number;
  enqueued: number;
  skipped: { campaign: string; reason: string }[];
}

// Início do dia de hoje em BRT (UTC-3), devolvido como ISO UTC.
function brtDayStartUtcIso(): string {
  const now = new Date();
  // "agora" em BRT
  const brt = new Date(now.getTime() - 3 * 3600_000);
  const y = brt.getUTCFullYear();
  const m = brt.getUTCMonth();
  const d = brt.getUTCDate();
  // meia-noite BRT = 03:00 UTC do mesmo dia
  return new Date(Date.UTC(y, m, d, 3, 0, 0)).toISOString();
}

// Hora atual (0-23) em BRT.
function brtHour(): number {
  const brt = new Date(Date.now() - 3 * 3600_000);
  return brt.getUTCHours();
}

// ── Metas do mix automático (decisão Bruno 08/Out: Amazon e fralda = melhor comissão) ──
// 22/Out (Bruno: "vamos retornar o que estava funcionando"): mix da operação MANUAL que vendia ~2x mais
// (grupo #2, 07–16/10: ML 45%, Amazon 33%, fralda 20%, Shopee o resto; 41% com cupom; preço mediano R$46).
// Era (08/Out): fralda 35% + Amazon 45%, só @promocaozinha.
// 12/Nov (Bruno, via Tio Patinhas: "postar menos fraldas... ofertas que vendem bem"): 3 meses de venda × posts mostraram
// fralda = 21% da geral e comissão caindo (ago R$3,7 mil > out R$2,1 mil); saúde do bebê 6% dos posts e 8% da venda;
// amamentação 10% × 6%, brinquedo 6% × 3%. Fralda na geral: meta 13%, teto 15%, só marca forte (Huggies/Pampers);
// o resto das fraldas fica pro grupo de Fraldas. Era 20% (22/Out).
// 08/Dez (Garimpeira, Bruno: "faz o item 1, 2 e 3"): fralda Pampers/Huggies é o que mais vende (Amazon fralda M/G/XG
// vendeu em 54 a 64% dos posts em 30 dias); era meta 13% / teto 15% (a equipe postava ~20%).
const META_FRALDA = 0.20;
const TETO_FRALDA = 0.25;
const FRALDA_BOA = /huggies|pampers/i;
// 28/12 (Bruno: "manda ver"; era de 12/11: só Huggies/Pampers na geral): marca mais barata volta à geral das Maternas só
// com preço que chama atenção, até R$ 1,00 a unidade, no máx. 2 por dia (1 até o meio-dia). De 22 a 28/12 a regra antiga barrou 12 dessas;
// na equipe eram 39% dos posts de fralda. Teto baixo porque a comissão por unidade é cerca de metade da Huggies/Pampers.
const FRALDA_BARATA = /m[oô]nica|pom ?pom|personal|babysec|mamy ?poko/i;
const TETO_FRALDA_BARATA = 2, MAX_FRALDA_BARATA = 1;
// 26/Nov (estudo produtos, Bruno: "pode aplicar as 5"): saúde era 10% (com Bepantol/assadura dentro) e os aparelhos
// (termômetro, aspirador nasal, umidificador) chegaram a 5% dos posts contra ~1% da equipe. Meta 6% + teto de aparelho 3%.
const META_SAUDE = 0.06;
const SAUDE_APAR = /aspirador nasal|sugador|term[oô]metro|nebuliz|inalador|umidificador|seringa|lavagem nasal|soro fisiol/i;
const TETO_SAUDE_APAR = 0.03;
const SAUDE = /aspirador nasal|sugador nasal|term[oô]metro|nebuliz|inalador|esteriliz|aquecedor de mamadeira|umidificador|bepantol|pomada|assadura|desitin|weleda|hipogl|bab[aá] eletr|monitor de beb|ru[ií]do branco/i;
// 26/Nov: lenço/algodão foi a 12% dos posts (equipe 3–5%, e vendia igual). Meta 4% e teto 5% (vale também pro campeão).
const META_LENCO = 0.06; // 08/Dez: 4% > 6% (lenço vendeu em 32% dos posts em 30 dias)
const TETO_LENCO = 0.05;
const LENCO = /len[çc]os? umedecid|toalhas? umedecid/i;
const TETO_AMAMENTA = 0.06;
const AMAMENTA = /mamadeira|bomba (de |tira )|tira ?leite|extrator|amamenta|chupeta|mordedor|copo de transi|prato|potinho|babador|cadeira de alimenta/i;
// 24/12 (Bruno: "pode corrigir tudo"): prato, copo, babador, cadeirão e mordedor gastavam o teto da amamentação e quase
// não saíam (alimentação: 3% dos posts, equipe 10%). Na rotina contam na família deles (campaigns.regras); amamentação
// até 3% (equipe 2%) e brinquedo até 6% (equipe 5%), sobre o dia planejado.
const NAO_AMAMENTA = /mordedor|copo de transi|prato|potinho|babador|cadeira de alimenta/i;
const TETO_AMAMENTA_ROTINA = 0.03;
const TETO_BRINQUEDO_ROTINA = 0.06;
const TETO_BRINQUEDO = 0.04;
const BRINQUEDO = /brinquedo|pel[uú]cia|chocalho|boneca|blocos|m[oó]bile|montessori|quebra-?cabe/i;
// 12/Nov (Bruno: "pelo menos umas 3x por dia... eletrodomésticos, eletrônicos ou coisas pra maternidade, tipo babá
// eletrônica, airfryer, aspirador nasal"): 1 a cada 12 posts da geral (70/dia → ~6; fim de semana 30 → 3). Vem dos
// coletores das Maternas e, se faltar, do Geek (só o que serve pra mãe — GEEK_SERVE_MAE).
const GADGET_A_CADA = 12;
const GADGET = /bab[aá] eletr|air ?fryer|fritadeira|aspirador nasal|sugador nasal|esteriliz|aquecedor de mamadeira|umidificador|purificador|liquidificador|mixer|processador de alimento|aspirador (de )?p[oó]|aspirador vertical|rob[oô] aspirador|aspirador rob|panela el[eé]trica|cafeteira|ventilador|term[oô]metro (digital|infravermelho|de testa)|nebuliz|monitor de beb|c[aâ]mera (de seguran|wi-?fi|para beb)|extrator de leite|bomba (de |tira )?leite el|ru[ií]do branco|sanduicheira|batedeira|micro-?ondas|forno el[eé]trico/i;
/** tipo do aparelho (1ª palavra do que casou: "termometro", "baba", "air"...) — não repetir o mesmo tipo no dia */
const tipoGadget = (t: string | null) => ((t || "").match(GADGET)?.[0] || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/\s+/)[0].replace(/^air$/, "fritadeira").replace(/^sugador$/, "aspirador");
const ehGadget = (t: string | null) => !!t && GADGET.test(t) && !GEEK_SO_GEEK_RE.test(t);
// 26/Nov (estudo produtos): o que a equipe postava e o robô parou. Só na geral das Maternas.
//  - enxoval e equipamento de marca conhecida (cadeirão, carrinho, berço, babá, banheira, bomba, mamadeira, roupa):
//    ~20% dos posts. A equipe tinha 15% e essa família chegou a 19% da comissão em agosto.
//  - Natura (loja da Day): a equipe postava ~3%; hoje entrava quase nunca (sem meta).
//  - leite, fórmula, papinha: equipe ~2%, robô 0,2%.
//  - Shopee: teto 10% (foi a 18%), e genérico sem marca abaixo de R$ 20 só com nota ≥4,8 e 1.000+ vendidos.
const META_EQUIP = 0.20;
const META_NATURA = 0.04;
const META_ALIMENTA = 0.02;
const TETO_SHOPEE = 0.10;
const META_SHOPEE = 0.15; // 05/Dez: 8% > 15% (Bruno: "aumenta as postagens de Shopee"); teto 10 > 18 em campaigns.regras
const ehEquipBom = (o: { title?: string | null; price_current?: number | null }) => { const t = o.title || ""; const p = o.price_current ?? 0; return EQUIP.test(t) && MARCA_BOA.test(t) && p >= 30 && p <= 800; };
const ehEquipOk = (o: { title?: string | null; price_current?: number | null; platform?: string | null }) => { const t = o.title || ""; const p = o.price_current ?? 0; return EQUIP.test(t) && p >= 100 && p <= 800 && o.platform !== "shopee"; };
const ehEquip = (o: { title?: string | null; price_current?: number | null; platform?: string | null }) => ehEquipBom(o) || ehEquipOk(o);
/** tipo do equipamento (carrinho, berco, baba...) pra variar no dia: na simulação saíram 4 carrinhos Burigotto em 25 posts */
const tipoEquip = (t: string | null) => ((t || "").match(EQUIP)?.[0] || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/\s+/)[0];
const ehNatura = (o: { url?: string | null; affiliate_url?: string | null }) => /natura\.com/i.test(`${o.url ?? ""} ${o.affiliate_url ?? ""}`);
/** "+8,2 mil" > 8200 · "+500" > 500 */
const vendidosNum = (v: unknown) => { const s = String(v ?? "").toLowerCase().replace(/\+/g, "").trim(); const n = parseFloat(s.replace(/\.(?=\d{3})/g, "").replace(",", ".")); return Number.isFinite(n) ? (/mil/.test(s) ? n * 1000 : n) : 0; };
const genericoShopee = (o: Cand) => {
  if (o.platform !== "shopee" || (o.price_current ?? 0) >= 20 || MARCA_BOA.test(o.title || "")) return false;
  const pm = (o.promo_meta ?? {}) as Record<string, unknown>;
  return !(Number(pm.rating ?? 0) >= 4.8 && vendidosNum(pm.vendidos) >= 1000);
};
// 26/Nov (Bruno: "manda ver em tudo", orientação de casa e beleza tirada dos concorrentes, 40 posts/dia cada):
//  Lar: cozinha ~12, limpeza ~10, cama e banho ~6, eletroportátil ~6, organização ~4, eletro grande 1-2 (só com desconto forte).
//  Mãe: cabelo ~10, pele ~8, perfume e corpo ~8, bem-estar ~6, maquiagem ~5, aparelho ~3. Natura e Boticário dentro de corpo.
//  Marca conhecida primeiro em cada categoria; no Mãe, produto sem marca abaixo de R$ 20 fica de fora.
const PERFIL_MAE = "aa6b7dcb-11c6-4e8f-bcab-5965ec51462d";
const COTA_LAR: Record<string, number> = { cozinha: 0.30, limpeza: 0.25, cama_banho: 0.15, eletroportatil: 0.15, organizacao: 0.10, eletro_grande: 0.04 };
const COTA_MAE: Record<string, number> = { cabelo: 0.25, pele: 0.20, corpo_perfume: 0.20, bem_estar: 0.15, maquiagem: 0.12, aparelho: 0.08 };
const MARCA_CASA = /tramontina|brinox|oikos|marinex|electrolux|brastemp|consul|philco|mondial|arno|oster|brit[aâ]nia|walita|philips|wap\b|midea|samsung|\blg\b|black.?decker|cadence|karsten|buddemeyer|santista|altenburg|teka|emma|tok ?& ?stok|stanley|lyor|oxford|rochedo|panelux|tupperware|electrolux|omo\b|yp[eê]|downy|comfort|vanish|veja\b|brilhante|ariel|neve\b|lysoform|cif\b|scott|kitchenaid|nespresso|dolce gusto|tres cora|mallory|gallant|hamilton beach|ordene|plasutil|sanremo|coza|polishop/i;
const MARCA_BELEZA = /natura|botic[aá]rio|eudora|\bo\.u\.i\b|oc[eé]ane|granado|l.?occitane|lor[eé]al|elseve|pantene|wella|k[eé]rastase|redken|joico|lola|salon line|truss|siage|inoar|tresemm[eé]|cadiveu|bra[eé]\b|nivea|dove|neutrogena|cetaphil|la roche|vichy|cerave|bioderma|eucerin|principia|sallve|creamy|episol|isdin|bio.?oil|ruby rose|vult|maybelline|max love|mari maria|bruna tavares|boca rosa|philips|taiff|brit[aâ]nia|mondial|cadence|gama|oral.?b|vitafor|growth|integralmedica|max titanium|dux\b|essential nutrition|sanavita|verisol|nestl[eé]|tr[eê]s cora|melitta|nescaf[eé]/i;
const ehEletroGrandeBom = (o: { title?: string | null; price_current?: number | null; price_original?: number | null; discount_pct?: number | null }) => {
  const d = o.discount_pct ?? (o.price_original && o.price_current ? Math.round((1 - o.price_current / o.price_original) * 100) : 0);
  return d >= 25;
};
const META_ML = 0.45;
const META_AMAZON = 0.33;
// 20/Nov: Magalu entra nas Maternas (vitrine da Day, link sem API). Só aparece depois que o Chrome leu foto e preço.
// 08/Dez (Garimpeira): 10% > 2%. Magalu deu R$ 63 de comissão em 30 dias com ~90 posts nas Maternas.
const META_MAGALU = 0.06; // 16/12: equipe postava 6% de Magalu no grupo #1 (2,9/dia), 65% com link do app
// 25/Nov (Bruno: "pode colocar Magalu para rodar novamente nos grupos de ofertas mas coloca nos grupos de lar"):
// no grupo do Lar a Magalu vira 30% (era o que a equipe postava de Magalu: lavanderia, cozinha, casa).
const PERFIL_LAR = "9b2a012e-4d44-41b3-8f1c-896c55c57d18";
// 08/Dez (Garimpeira, Bruno: "faz isso"): Lar 30% > 10% (concorrentes quase não postam Magalu em casa: 49 de 5.800)
const metaMagalu = (perfil: string | null) => (perfil === PERFIL_LAR ? 0.10 : META_MAGALU);
const MONTADA_MS = 15 * 60_000; // 21/12: oferta montada do Promoçãozinha só sai até 15 min depois do post dele
const CANAL_REF = "@promocaozinha"; // canal do Telegram mais parecido com o grupo real
const CANAL_FRESCO_MS = 6 * 3600_000; // item do canal vale se chegou nas últimas 6h (canal parado → cai nos coletores)
const isFralda = (t: string | null) => /\bfralda/i.test(t || "");
// 27/12 (Bruno: "pode"): na geral das Maternas, fralda acima de R$ 3 a unidade não sai (saiu Pampers Overnight a R$ 7,59 cada;
// as comuns custam de R$ 0,93 a R$ 2,02). Só quando o título diz a quantidade. Kit: multiplica pelos pacotes, pra não barrar à toa.
const MAX_POR_FRALDA = 3;
export const fraldaCara = (o: { title?: string | null; price_current?: number | null }) => {
  const t = o.title || "", q = isFralda(t) && !/\s\+\s/.test(t) ? qtyFromTitle(t) : null; // "+ creme": o preço não é só da fralda
  const kit = +(t.match(/\bkit (?:com |c\/ ?)?(\d)\b/i)?.[1] ?? 1) || 1;
  return !!q && (o.price_current ?? 0) / (q * kit) > MAX_POR_FRALDA;
};
/** preço por fralda pela quantidade do título, ou pelo preço por unidade que a Amazon informa; null = não dá pra saber */
export const precoPorFralda = (o: { title?: string | null; platform?: string | null; price_current?: number | null; promo_meta?: unknown }): number | null => {
  const t = o.title || "", p = o.price_current ?? 0;
  if (!p || /\s\+\s/.test(t)) return null;
  const q = qtyFromTitle(t);
  if (q) return p / q; // kit: divide só por 1 pacote, então nunca parece mais barata do que é
  const pm = (o.promo_meta ?? {}) as { unit_price?: number | null; montada?: unknown };
  const u = o.platform === "amazon" && !pm.montada ? pm.unit_price ?? 0 : 0;
  return u > 0 && u < p / 5 ? u : null;
};
const ehFraldaBarata = (t: string | null | undefined) => isFralda(t ?? null) && !FRALDA_BOA.test(t || "") && FRALDA_BARATA.test(t || "");
/** código do produto na loja (ASIN / item Shopee / MLB) — o mesmo produto vem com nome diferente do Telegram e do coletor */
const idProduto = (url: string | null | undefined): string | null => {
  const u = url || "";
  const m = u.match(/\/dp\/([A-Z0-9]{10})/) || u.match(/shopee\.com\.br\/(?:product\/\d+\/|.*-i\.\d+\.)(\d+)/) || u.match(/(MLBU?-?\d{6,})/i);
  return m ? m[1].replace("-", "").toUpperCase() : null;
};
// 23/12 (pente das 12h42: piscina Mor MLB12238126 saiu 12h20 e 12h40; 22/12 Pampers G e Desitin): a oferta do coletor do
// ML guarda o link curto (meli.la), sem o código do produto. Nesse caso o código vem do source_ref.
export const idOferta = (o: { url?: string | null; source_ref?: string | null }): string | null => {
  const id = idProduto(o.url);
  if (id) return id;
  const r = o.source_ref || "";
  const m = r.match(/(?:^|_)(MLBU?\d{6,})(?:_|$)/i) || r.match(/amazon_([A-Z0-9]{10})(?:_|$)/);
  if (m) return m[1].toUpperCase();
  const tg = r.match(/^tg_ml_(\d{6,})(?:_|$)/);
  return tg ? "MLB" + tg[1] : null;
};
const chaveProduto = (t: string | null) => (t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim().slice(0, 40);

interface Cand {
  id: string; title: string | null; platform: string | null; source: string;
  kind?: string | null; url?: string | null; source_ref?: string | null; affiliate_url?: string | null; discount_pct?: number | null; price_current?: number | null; price_original?: number | null;
  coupon_code?: string | null;
  extra_text?: string | null; promo_meta?: Record<string, unknown> | null;
  geek?: boolean;
}

// 11/11 (Bruno, via Mr. Ocean 10/Nov: "não postar nada no Brunotropolis"; o que serve pro público das mães vai pras
// Maternas). Do Geek só entra casa, cozinha, eletrônico de uso e utilidade; nada de game, colecionável ou cultura pop.
// No máximo 1 a cada 4 posts da geral das Maternas. Só no dia; no 12 volta sozinho.
const PERFIL_MATERNAS = "8e8332fa-ebd8-41d5-948f-21bb6cd27a97";
const PERFIL_GEEK = "f3887ae2-7b2c-462b-8984-e1e6618a0ba6";
const GEEK_SERVE_MAE = /air ?fryer|fritadeira|panela|liquidificador|cafeteira|chaleira|sanduicheira|batedeira|mixer|processador de alimento|forno|micro-?ondas|aspirador|\bmop\b|ventilador|umidificador|purificador|ferro de passar|vaporizador|secador|chapinha|escova (de dentes|alisadora|secadora)|l[âa]mpada|tomada inteligente|smart plug|plugue|echo (dot|pop|show|spot)|alexa|kindle|power ?bank|carregador|fone|earbuds?|smartwatch|rel[óo]gio inteligente|smart ?band|c[âa]mera de seguran|c[âa]mera wi-?fi|bab[áa] eletr|organizador|garrafa t[ée]rmica|copo t[ée]rmico|toalha|len[çc]ol|travesseiro|edredom|cobertor|balan[çc]a|term[ôo]metro|fita led|luminária|alimentador autom|smart tv|tv \d|tablet|celular|smartphone|caixa de som/i;
// brinquedo fora do Brunotropolis (25/Nov): palavra brinquedo, faixa etária de criança (5Y+, 3+ anos), marcas de brinquedo infantil
const BRINQUEDO_GEEK = /brinquedo|\b\d{1,2} ?y\+|\b\d{1,2}\+ ?anos|\bhot ?wheels\b|\bpista\b|boneca|barbie|pel[uú]cia|playmobil|\bnerf\b|massinha|play-?doh|fisher.?price|patrulha canina|infantil|\bkids\b|\bcrian[cç]a/i;
const GEEK_SO_GEEK_RE = /gamer|gaming|monitor gamer|light ?bar|retrovisor|espelho/i;
const GEEK_SO_GEEK = /gamer|gaming|\bgame|jogo|playstation|\bps[45]\b|xbox|nintendo|switch|controle|funko|estatueta|colecion|figura|action figure|star wars|marvel|\bdc\b|batman|homem[- ]aranha|spider|harry potter|hogwarts|mario|pok[ée]mon|anime|mang[áa]|lego|groot|dragon|mouse|teclado|headset|monitor|ssd|hd externo|placa de v|hub usb|hdmi|suporte|caneca|geek|nerd|programador/i;
const geekServeMae = (t: string | null) => !!t && GEEK_SERVE_MAE.test(t) && !GEEK_SO_GEEK.test(t);
const META_GEEK_1111 = 0.25;

// ── Data dupla (10/10, 11/11…): dia de mais venda (ML 2–3,5x nas duplas 7/7, 8/8, 9/9). Decisão Bruno 10/Out:
// puxa de TODOS os canais do Telegram (os que postam primeiro de manhã) alternando com os nossos coletores,
// maior desconto primeiro nos dois, + cupons de loja.
const META_CUPOM_DUPLA = 0.25;
// 26/Out (Bruno: "pela manhã, aumente as postagens de cupons no grupo do ofertas"): post de CUPOM volta pros
// 170 grupos em dia normal (no manual ~41% dos posts levavam cupom). Manhã 8h–11h = 40% dos posts; resto do dia 20%.
// Mesma régua do grupo de Cupons (código limpo, fresco 3h, sem repetir código no dia, mata o ESGOTADO).
// 31/Out (Bruno: "vamos diminuir os cupons, coloca concentrado pela manhã"): saíam 29% de posts só de cupom
// (20 de 70; equipe ~3%). Tarde sem post de cupom na Maternas; a antecipação também só vale até 11h na Maternas.
const META_CUPOM_MANHA = 0.40;
const META_CUPOM_DIA = 0;
// 29/Out (Bruno: "faz"): mapa manual × automático (grupo #1, 20/08–09/10 × 17–28/10) mostrou que o manual
// (1) repostava os campeões de venda da Amazon (Bepantol, Huggies, Pampers, Granado… até 11x em 51 dias) e
// (2) vendia produto caro de bebê no ML (babá eletrônica, cadeira de carro, carrinho, berço = 31% da comissão ML),
// que o "até R$60 primeiro" empurrava pro fim. Campeão = offers.campeao (Amazon Refresh mantém o preço do dia).
// 29/Out (Tio Patinhas, Bruno: "pode mandar ver"): lista foi de 19 pra 35 campeões e passa a valer também no
// fim de semana (com 19 só chegava a ~12% dos posts; o manual repetia em mais da metade dos posts de Amazon).
const META_CAMPEAO = 0.20;
const CAMPEAO_INTERVALO_MS = 1 * 86400_000; // o mesmo campeão no máx. 1x por dia (era 3 dias até 12/11, Tio Patinhas: saía ~4% contra meta de 20%)
const CAMPEAO_PRECO_FRESCO_MS = 6 * 3600_000; // Amazon: só reposta com preço conferido nas últimas 6h
const META_ML_CARO = 0.12; // 10/Dez (Bruno: "aplique todos os ajustes"): 5% > 12%. Venda de R$ 200+ é ~42% da comissão do ML; o corte de 08/12 olhou % de post que vende, não quanto paga
// 10/Dez: básico de bebê no ML (pomada, sabão e amaciante): vendia sem a gente postar; 12 grupos concorrentes postam sabão. Só geral das Maternas.
const META_ML_BASICO = 0.08;
const ML_BASICO = /bepantol|hipogl|desitin|pomada|sab[aã]o (l[ií]quido|em p[oó])|lava.?roupas|amaciante/i;
const ehMlBasico = (o: Cand) => o.platform === "ml" && ML_BASICO.test(o.title || "") && (o.price_current ?? 0) > 0 && (o.price_current ?? 0) <= 130;
// 27/12 (Garimpeira, Bruno: "Manda ver"): dezembro de 2025 x agora no ML. Sabão e pomada ocupavam 61 de 276 posts do ML e
// deram R$ 38; algodão (42 itens em 2025) não saía e roupa quase não. Na geral das Maternas, só no ML: sabão 1 por dia,
// pomada 1 por dia; as vagas vão pra algodão, brinquedo e roupa de bebê; oferta dos canais ou com cupom vai primeiro
// (5,6 cliques por post x 3,5). Medir por clique por post do ML em 1 semana (04/01).
const ML_SABAO = /sab[aã]o|lava.?roupas|amaciante|tira.?manchas/i;
const ML_POMADA = /bepantol|hipogl|desitin|pomada|assadura/i;
const TETO_ML_SABAO = 1, TETO_ML_POMADA = 1, TETO_ML_ALGODAO = 1, PRECO_MAX_ALGODAO_ML = 50; // algodão: 27/12 saíram 2 no 1º dia, a vaga garantia 1 mas não limitava
const ALGODAO = /algod[aã]o (quadrado|hidr[oó]filo|em (disco|bola|rolo|quadrad))|quadrad(os?|inhos?) de algod|(discos?|bol(as|inhas)) de algod/i;
const ROUPA_BEBE = /\bbod(y|ies)\b|macac[aã]o|mij[aã]o|conjunto|pijama|\bmeias?\b|sapatinho|camiseta|vestido|roupa/i;
const soMlProduto = (o: { platform?: string | null; kind?: string | null }) => o.platform === "ml" && o.kind !== "cupom";
const ML_VOLTA: { nome: string; util: number; fds: number; serve: (o: Cand) => boolean }[] = [
  { nome: "algodao", util: 1, fds: 1, serve: (o) => ALGODAO.test(o.title || "") },
  { nome: "brinquedo", util: 2, fds: 1, serve: (o) => BRINQUEDO.test(o.title || "") && /beb[eê]|infantil|montessori|chocalho|mordedor|m[oó]bile/i.test(o.title || "") && (o.price_current ?? 0) <= 150 },
  { nome: "roupa", util: 2, fds: 1, serve: (o) => ROUPA_BEBE.test(o.title || "") && SINAL_BEBE.test(o.title || "") && !/mamadeira|fantasia|carnaval|juvenil/i.test(o.title || "") && (o.price_current ?? 0) <= 100 },
];
const BEBE_CARO = /cadeira (de|para) (carro|auto)|cadeirinha|beb[eê] conforto|bab[aá] eletr|carrinho de beb|carrinho (de )?passeio|ber[çc]o|banheira|cercadinho|andador|canguru|monitor/i;
const ehMlCaro = (o: Cand) => o.platform === "ml" && BEBE_CARO.test(o.title || "") && (o.price_current ?? 0) >= 100;
// 21/12 noite (simulação de 22/12: 3 bebê conforto Cosco e 2 berços Serenata no mesmo dia): no máx. 2 do mesmo tipo
// de item caro do ML por dia. A regra "no máx. 2 do mesmo tipo" existia (equipVaria) mas tinha ficado sem uso.
const tipoCaro = (t: string | null) => ((t || "").match(BEBE_CARO)?.[0] || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/)[0];
function ehDataDupla(): boolean {
  const brt = new Date(Date.now() - 3 * 3600_000);
  return brt.getUTCDate() === brt.getUTCMonth() + 1;
}
const desconto = (o: Cand) =>
  o.price_original && o.price_current && o.price_original > o.price_current
    ? Math.round(100 * (1 - o.price_current / o.price_original)) : 0;

/**
 * Escolhe as próximas ofertas do automático puxando o mix pra meta do dia:
 *   fralda abaixo de 35% → fralda; Amazon abaixo de 45% → Amazon; senão o mais novo dos coletores.
 *   Pra fralda/Amazon, prefere o @promocaozinha (fresco, últimas 6h); sem item dele, usa os coletores.
 *   Nunca repete o mesmo produto no mesmo dia.
 */
export async function escolherOfertas(db: DB, c: AutoCampaign, n: number, dayStart: string): Promise<Cand[]> {
  // o que o automático já pôs hoje (publicado + na fila)
  const { data: hoje } = await db
    .from("publication_queue")
    .select("status, published_at, offer:offers(title, platform, kind, source, source_ref, url, affiliate_url, campeao, price_current, perfil_id)")
    .is("created_by", null)
    .contains("campaign_ids", [c.id])
    .gte("created_at", dayStart)
    .limit(500);
  // 21/12 rotina do dia (lib/rotina.ts): o que já saiu ou está na fila NESTA hora, por loja
  const rotina = usaRotina(c);
  const naHora = new Map<string, number>();
  const naFila = new Map<string, number>(); // 23/12: só o que ainda não saiu (pra descontar da próxima hora)
  if (rotina) {
    const h0 = inicioDaHora();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of (hoje ?? []) as any[]) if (r.offer && contaNaHora(r, h0)) {
      const l = lojaRotina(r.offer); naHora.set(l, (naHora.get(l) ?? 0) + 1);
      if (r.status === "pending") naFila.set(l, (naFila.get(l) ?? 0) + 1);
    }
    // 21/12 revisão: o que sobrou na fila de ontem sai primeiro hoje e também conta na hora
    const { data: velhos } = await db.from("publication_queue").select("offer:offers(platform, url, affiliate_url)")
      .is("created_by", null).contains("campaign_ids", [c.id]).in("status", ["pending", "publishing"]).lt("created_at", dayStart).limit(50);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of (velhos ?? []) as any[]) if (r.offer) { const l = lojaRotina(r.offer); naHora.set(l, (naHora.get(l) ?? 0) + 1); naFila.set(l, (naFila.get(l) ?? 0) + 1); }
  }
  let lojaFiltro: LojaRotina | null = null;
  const daLoja = (o: Cand) => !lojaFiltro || lojaRotina(o) === lojaFiltro;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const feitos = ((hoje ?? []) as any[]).map((r) => r.offer).filter(Boolean) as { title: string | null; platform: string | null; kind?: string | null; source?: string | null; url?: string | null; source_ref?: string | null; affiliate_url?: string | null; campeao?: boolean; price_current?: number | null }[];
  let total = feitos.length;
  let nCampeoes = feitos.filter((o) => o.campeao).length;
  let nMlCaro = feitos.filter((o) => ehMlCaro(o as Cand)).length;
  const tiposCaro = new Map<string, number>();
  feitos.filter((o) => ehMlCaro(o as Cand)).forEach((o) => { const k = tipoCaro(o.title); tiposCaro.set(k, (tiposCaro.get(k) ?? 0) + 1); });
  const caroVaria = (x: Cand) => (tiposCaro.get(tipoCaro(x.title)) ?? 0) < 2;
  // 21/12 noite (Bruno: "todos os produtos do Mercado Livre... sendo mais caros, sendo que na equipe nenhum é nesse valor";
  // "ajusta ML"): a equipe (abr, mai, jun, ago, dia útil) postava no ML 3,8 por dia acima de R$ 200, 1 acima de R$ 500 e
  // 0,5 acima de R$ 700; a simulação de 22/12 tinha 7, 4 e 3 (um de R$ 1.287), dois na mesma hora. Na geral das Maternas:
  // ML até R$ 700, no máx. 4 acima de R$ 200 e 1 acima de R$ 500 por dia, e 1 acima de R$ 200 por hora.
  const precoMl = (o: { platform?: string | null; kind?: string | null; price_current?: number | null }) => (o.platform === "ml" && o.kind !== "cupom" ? o.price_current ?? 0 : 0);
  let mlAcima200 = feitos.filter((o) => precoMl(o) > 200).length;
  let mlAcima500 = feitos.filter((o) => precoMl(o) > 500).length;
  let mlCaroHora = 0;
  if (rotina) {
    const h0 = inicioDaHora();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of (hoje ?? []) as any[]) if (r.offer && precoMl(r.offer) > 200 && contaNaHora(r, h0)) mlCaroHora++;
  }
  let nMlSabao = feitos.filter((o) => soMlProduto(o) && ML_SABAO.test(o.title || "")).length;
  let nMlPomada = feitos.filter((o) => soMlProduto(o) && ML_POMADA.test(o.title || "")).length;
  const nVolta = new Map(ML_VOLTA.map((v) => [v.nome, feitos.filter((o) => soMlProduto(o) && v.serve(o as Cand)).length]));
  let nMlBasico = feitos.filter((o) => ehMlBasico(o as Cand)).length;
  let fraldas = feitos.filter((o) => isFralda(o.title)).length;
  let nFraldaBarata = feitos.filter((o) => ehFraldaBarata(o.title)).length;
  let amazons = feitos.filter((o) => o.platform === "amazon").length;
  let mls = feitos.filter((o) => o.platform === "ml").length;
  let shopees = feitos.filter((o) => o.platform === "shopee").length;
  let magalus = feitos.filter((o) => o.platform === "magalu").length;
  let nSaude = feitos.filter((o) => SAUDE.test(o.title || "")).length;
  let nLenco = feitos.filter((o) => LENCO.test(o.title || "")).length;
  const ehAmamenta = (tt: string) => AMAMENTA.test(tt) && !(rotina && NAO_AMAMENTA.test(tt) && !/amamenta|mamadeira|chupeta|bomba/i.test(tt));
  let nAmamenta = feitos.filter((o) => ehAmamenta(o.title || "")).length;
  let nBrinq = feitos.filter((o) => BRINQUEDO.test(o.title || "")).length;
  let nGadget = feitos.filter((o) => ehGadget(o.title)).length;
  let nEquip = feitos.filter((o) => ehEquip(o)).length;
  const tiposEquip = new Map<string, number>();
  feitos.filter((o) => ehEquip(o)).forEach((o) => { const k = tipoEquip(o.title); tiposEquip.set(k, (tiposEquip.get(k) ?? 0) + 1); });
  const equipVaria = (x: Cand) => (tiposEquip.get(tipoEquip(x.title)) ?? 0) < 2; // no máx. 2 do mesmo tipo por dia antes de repetir
  let nNatura = feitos.filter((o) => ehNatura(o)).length;
  let nAlimenta = feitos.filter((o) => ALIMENTA.test(o.title || "")).length;
  let nSaudeApar = feitos.filter((o) => SAUDE_APAR.test(o.title || "")).length;
  const maternas = c.perfil_id === PERFIL_MATERNAS;
  // 26/Nov (Bruno: "quero a segunda opção, mas quero por campanha"): categorias, cotas, tetos, marcas e filtros vêm de
  // campaigns.regras (aba Regras no painel). Antes ficavam fixos aqui (COTA_LAR, COTA_MAE, META_EQUIP...).
  const R: RegrasCampanha | null = lerRegras(c.regras);
  const nCat = new Map<string, number>();
  const nTipo = new Map<string, number>();
  const contaCat = (o: { title?: string | null; url?: string | null; affiliate_url?: string | null }) => {
    if (!R) return; const k = categoriaDe(R, o); if (!k) return;
    nCat.set(k.nome, (nCat.get(k.nome) ?? 0) + 1);
    if (k.variar) { const tp = k.nome + ":" + (palavraQueCasou(k.palavras, o.title) ?? ""); nTipo.set(tp, (nTipo.get(tp) ?? 0) + 1); }
  };
  feitos.forEach(contaCat);
  const nLoja = new Map<string, number>();
  feitos.forEach((o) => { const g = grupoLoja(o); nLoja.set(g, (nLoja.get(g) ?? 0) + 1); });
  const tiposGadget = new Set(feitos.filter((o) => ehGadget(o.title)).map((o) => tipoGadget(o.title)));
  // 11/11: Shopee paga comissão extra de 6% até 12/11 (API shopeeOfferV2, Mãe e Bebê incluso) → 1/3 dos produtos
  const metaShopee1111 = ehDia1111() && c.perfil_id === PERFIL_MATERNAS ? 0.33 : 0;
  // 27/11 (Bruno: "aumentamos um pouco a proporção de magalu, natura e shopee", "pode ligar 170"): na geral das Maternas
  // no plantão: Amazon 30%, ML 30%, Shopee 20%, Magalu 12%, Natura 8% (dia normal: ML 45%, Amazon 33%, Magalu 10%)
  const mixBlack = !ehDia1111() && ehDiaFritar() && !!plantaoHoje()?.mixBlack && c.perfil_id === PERFIL_MATERNAS && (c.categoria ?? "geral") === "geral";
  // 01/Dez (Tio Patinhas, Bruno: "manda ver"): Shopee tinha só teto (10%), sem piso. As cotas de 26/11 ocuparam a fila
  // e a Shopee caiu pra 0 a 1 post por dia na geral (era 12 a 15); venda foi de ~20 pra 3 itens/dia. Piso de 8% na geral.
  const pisoShopee = c.perfil_id === PERFIL_MATERNAS && (c.categoria ?? "geral") === "geral" ? META_SHOPEE : 0;
  const metaShopee = mixBlack ? 0.20 : Math.max(metaShopee1111, pisoShopee);
  const metaMl = mixBlack ? 0.30 : META_ML, metaAmazon = mixBlack ? 0.30 : META_AMAZON;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let nGeek = feitos.filter((o: any) => o.perfil_id === PERFIL_GEEK).length;
  const usados = new Set(feitos.map((o) => chaveProduto(o.title)));
  const idsUsados = new Set(feitos.map((o) => idOferta(o)).filter(Boolean) as string[]);
  // 29/12: o mesmo produto de outra loja também conta como repetido no dia (colônia Kaiak: 10h50 no ML e 13h59 na Natura)
  const titulosHoje = maternas ? feitos.filter((o) => o.kind !== "cupom").map((o) => ({ t: o.title, l: lojaRotina(o) })) : [];
  const jaFoi = (o: Cand) => usados.has(chaveProduto(o.title)) || (!!idOferta(o) && idsUsados.has(idOferta(o)!))
    || (maternas && o.kind !== "cupom" && titulosHoje.some((x) => x.l !== lojaRotina(o) && mesmoProduto(x.t, o.title)));

  const dupla = ehDataDupla();
  // 26/Nov: extra_text e promo_meta entram pra lista de bloqueio e venda internacional (bloqueados.ts)
  const campos = "id, title, platform, source, source_ref, kind, url, affiliate_url, discount_pct, price_current, price_original, coupon_code, extra_text, promo_meta";
  const bloqueios = await carregarBloqueios(db);
  const base = () => db.from("offers").select(campos).eq("perfil_id", c.perfil_id!).eq("status", "draft")
    .eq("kind", "produto").not("image_url", "is", null).not("affiliate_url", "is", null);
  const fresco = new Date(Date.now() - CANAL_FRESCO_MS).toISOString();
  let qCanal = base().eq("source", "telegram").gte("created_at", fresco);
  // 22/Out: todos os canais do Telegram (já passaram pelo filtro de nicho), não só o @promocaozinha
  void CANAL_REF;
  const [{ data: canal }, { data: coletores }, { data: cupons }] = await Promise.all([
    qCanal.order("created_at", { ascending: false }).limit(300),
    base().eq("source", "auto")
      .gte("created_at", new Date(Date.now() - 48 * 3600_000).toISOString())
      .order("created_at", { ascending: false }).limit(300),
    dupla
      ? db.from("offers").select(campos).eq("perfil_id", c.perfil_id!).eq("status", "draft").eq("kind", "cupom").is("coupon_meta->>so_categoria", null)
          .eq("source", "telegram").not("affiliate_url", "is", null).gte("created_at", fresco)
          .order("created_at", { ascending: false }).limit(100)
      : Promise.resolve({ data: [] }),
  ]);
  // dia normal: do canal só entram fralda e Amazon (o resto segue na curadoria manual).
  // data dupla: todo produto fresco do Telegram entra, maior desconto primeiro.
  // dia normal (22/Out): o que o manual fazia — com cupom e mais barato (até R$60) na frente, depois o mais novo
  const pref = (o: Cand) => (o.coupon_code ? 2 : 0) + (o.price_current != null && o.price_current <= 60 ? 1 : 0);
  const ordenar = (l: Cand[]) => (dupla ? l.sort((a, b) => desconto(b) - desconto(a)) : l.sort((a, b) => pref(b) - pref(a)));
  const poolCanal = ordenar((canal ?? []) as Cand[]);
  const poolCol = ordenar((coletores ?? []) as Cand[]);
  // 08/Dez: Natura e parceiros (Awin/Lomadee) entram aos montes e saíam do top 300 dos coletores; com meta_lojas,
  // busca um lote só deles (72h) pra cota ter de onde tirar
  if (R?.meta_lojas && Object.keys(R.meta_lojas).length) {
    const { data: rede } = await base().eq("source", "auto").is("platform", null)
      .gte("created_at", new Date(Date.now() - 72 * 3600_000).toISOString()).order("created_at", { ascending: false }).limit(400);
    const ja = new Set(poolCol.map((x) => x.id));
    poolCol.push(...ordenar(((rede ?? []) as Cand[]).filter((x) => !ja.has(x.id))));
  }
  if (ehDiaFritar() && c.perfil_id === PERFIL_MATERNAS) {
    const { data: doGeek } = await db.from("offers").select(campos).eq("perfil_id", PERFIL_GEEK).eq("status", "draft")
      .eq("kind", "produto").not("image_url", "is", null).not("affiliate_url", "is", null).in("source", ["auto", "telegram"])
      .gte("created_at", new Date(Date.now() - 36 * 3600_000).toISOString()).order("created_at", { ascending: false }).limit(400);
    const serve = ((doGeek ?? []) as Cand[]).filter((o) => geekServeMae(o.title)).map((o) => ({ ...o, geek: true }));
    poolCol.push(...ordenar(serve));
  }
  // gadget do Geek (todo dia, só pro posto de eletro/gadget; não entra no resto do mix)
  const poolGadgetGeek: Cand[] = [];
  if (c.perfil_id === PERFIL_MATERNAS) {
    const { data: gk } = await db.from("offers").select(campos).eq("perfil_id", PERFIL_GEEK).eq("status", "draft")
      .eq("kind", "produto").not("image_url", "is", null).not("affiliate_url", "is", null).in("source", ["auto", "telegram"])
      .gte("created_at", new Date(Date.now() - 48 * 3600_000).toISOString()).order("created_at", { ascending: false }).limit(400);
    poolGadgetGeek.push(...((gk ?? []) as Cand[]).filter((o) => geekServeMae(o.title) && ehGadget(o.title)).map((o) => ({ ...o, geek: true })));
  }
  let nTele = feitos.filter((o) => o.source === "telegram").length;
  let nAuto = feitos.filter((o) => o.source === "auto").length;
  const poolCupom = (cupons ?? []) as Cand[];
  // 31/12: tetos de aviso de cupom do ML por hora e de aspirador nasal por dia (só na geral das Maternas)
  const comTetos = c.perfil_id === PERFIL_MATERNAS && (c.categoria ?? "geral") === "geral";
  const uso = comTetos ? await usoDosTetos(db, c, dayStart) : { cupomMlHora: 0, nasalDia: 0 };
  const nasalCheio = (x: Cand) => comTetos && ehAspiradorNasal(x.title) && uso.nasalDia >= MAX_NASAL_DIA;
  if (!dupla) {
    const ids = await escolherPorCategoria(db, "cupons", c, n, dayStart);
    for (const id of ids) poolCupom.push({ id, kind: "cupom", title: null, platform: null, source: "telegram" });
    // 21/12 rotina: a loja do aviso de cupom, pra ele sair só quando a loja dele está atrasada na hora
    if (rotina && ids.length) {
      const { data: lj } = await db.from("offers").select("id, platform, url, affiliate_url").in("id", ids);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const m = new Map(((lj ?? []) as any[]).map((x) => [x.id, x]));
      for (const x of poolCupom) { const y = m.get(x.id); if (y) { x.platform = y.platform; x.url = y.url; x.affiliate_url = y.affiliate_url; } }
    }
  }
  // campeões: todo dia, fora do intervalo de 1 dia, não esgotado; Amazon só com preço conferido há pouco.
  // O que saiu há mais tempo vai primeiro.
  const poolCampeao: Cand[] = [];
  if (!dupla) {
    const { data: camps } = await db.from("offers").select(campos).eq("perfil_id", c.perfil_id!).eq("campeao", true)
      .in("status", ["draft", "published"]).not("image_url", "is", null).not("affiliate_url", "is", null).limit(200);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const vivos = ((camps ?? []) as any[]).filter((o) => !o.promo_meta?.esgotado && (o.platform !== "amazon"
      || Date.now() - new Date(o.promo_meta?.checked_at ?? 0).getTime() < CAMPEAO_PRECO_FRESCO_MS));
    if (vivos.length) {
      const { data: ult } = await db.from("publication_queue").select("offer_id, created_at")
        .in("offer_id", vivos.map((o) => o.id)).contains("campaign_ids", [c.id])
        .gte("created_at", new Date(Date.now() - 30 * 86400_000).toISOString()).limit(2000);
      const ultima = new Map<string, number>();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const r of (ult ?? []) as any[]) ultima.set(r.offer_id, Math.max(ultima.get(r.offer_id) ?? 0, new Date(r.created_at).getTime()));
      poolCampeao.push(...vivos.filter((o) => Date.now() - (ultima.get(o.id) ?? 0) >= CAMPEAO_INTERVALO_MS)
        .sort((a, b) => (ultima.get(a.id) ?? 0) - (ultima.get(b.id) ?? 0)));
    }
  }
  const metaCupom = dupla ? META_CUPOM_DUPLA : brtHour() < 11 ? META_CUPOM_MANHA : META_CUPOM_DIA;
  let nCupons = feitos.filter((o) => o.kind === "cupom").length;

  const escolhidos: Cand[] = [];
  // tetos da geral (12/Nov): fralda fraca nunca; fralda forte até 15%; amamentação até 6%; brinquedo até 4%
  // 15/12: na geral das Maternas, Amazon acima de R$ 200 só fralda. 18/12 (Bruno: "aplica a correção"): a vaga de
  // gadget do Geek pulava essa regra (saiu Air Fryer de R$ 698); agora as duas usam esta mesma checagem
  const amazonCaraNaGeral = (o: Cand) => maternas && (c.categoria ?? "geral") === "geral" && o.kind !== "cupom"
    && o.platform === "amazon" && (o.price_current ?? 0) > 200 && !isFralda(o.title || "");
  const permitido = (o: Cand) => {
    const t = Math.max(total, 1); const tt = o.title || "";
    // 25/Nov (Bruno: "no brunotropolis quero que não poste brinquedos", depois de sair pista Hot Wheels F1 5Y+)
    if (c.perfil_id === PERFIL_GEEK && BRINQUEDO_GEEK.test(tt)) return false;
    // 25/Nov (Bruno: "aplica a correção em tudo"): regra única do perfil, igual nos grupos e canais (regras-perfil.ts)
    if (o.kind !== "cupom" && foraDoPerfil(c.perfil_id, tt)) return false;
    if (o.kind !== "cupom" && nasalCheio(o)) return false;
    if (ehMlCaro(o) && !caroVaria(o)) return false;
    if (rotina && soMlProduto(o) && ((ALGODAO.test(tt) && ((o.price_current ?? 0) > PRECO_MAX_ALGODAO_ML || (nVolta.get("algodao") ?? 0) >= TETO_ML_ALGODAO)) || (ML_SABAO.test(tt) && nMlSabao >= TETO_ML_SABAO) || (ML_POMADA.test(tt) && nMlPomada >= TETO_ML_POMADA))) return false;
    if (maternas && (c.categoria ?? "geral") === "geral" && precoMl(o) > 200) {
      const p = precoMl(o);
      if (p > 700 || mlAcima200 >= 4 || (p > 500 && mlAcima500 >= 1) || (rotina && mlCaroHora >= 1)) return false;
    }
    // 21/12 noite: oferta montada do Promoçãozinha vale até 15 min depois de sair lá (depois o estoque/condição some)
    // 21/12 noite: Natura do Telegram sai com o preço e o cupom da loja de outra consultora (não confere na nossa);
    // a Natura da geral vem do coletor da loja da Day (preço lido na nossa loja)
    if (c.perfil_id === PERFIL_MATERNAS && o.source === "telegram" && /natura\.com/i.test(`${o.url ?? ""} ${o.affiliate_url ?? ""}`)) return false;
    const mont = (o.promo_meta as { montada?: { em?: string } } | null)?.montada;
    if (mont?.em && Date.now() - new Date(mont.em).getTime() > MONTADA_MS) return false;
    // 26/Nov (Bruno): lista de bloqueio do painel + nada de venda internacional
    if (o.kind !== "cupom" && motivoBloqueio(bloqueios, c.perfil_id, o)) return false;
    // 21/12 rotina: o teto de fralda conta sobre o dia planejado (a equipe concentrava fralda às 8h: 69% dos posts da hora,
    // 22% do dia); contado sobre o que já saiu, travava na 2ª fralda da manhã
    if (maternas && (c.categoria ?? "geral") === "geral" && o.kind !== "cupom" && fraldaCara(o)) return false;
    const barataOk = maternas && (c.categoria ?? "geral") === "geral" && ehFraldaBarata(tt)
      && nFraldaBarata < (horaBrt() < 12 ? 1 : TETO_FRALDA_BARATA) && (precoPorFralda(o) ?? 99) <= MAX_FRALDA_BARATA;
    if (isFralda(tt) && ((!FRALDA_BOA.test(tt) && !barataOk) || fraldas / (rotina ? Math.max(t, totalDoDia()) : t) >= TETO_FRALDA)) return false;
    const noDia = rotina ? Math.max(t, totalDoDia()) : t;
    if (ehAmamenta(tt) && !ehGadget(tt) && nAmamenta / noDia >= (rotina ? TETO_AMAMENTA_ROTINA : TETO_AMAMENTA)) return false;
    if (BRINQUEDO.test(tt) && nBrinq / noDia >= (rotina ? TETO_BRINQUEDO_ROTINA : TETO_BRINQUEDO)) return false;
    // 26/Nov: no Mãe, sem marca conhecida abaixo de R$ 20 fica de fora (pincel descartável, pomada sem marca...)
    if (R && o.kind !== "cupom") {
      if (foraDasRegras(R, o)) return false; // palavras proibidas, lojas permitidas, só marcas boas
      const cat = categoriaDe(R, o);
      if (R.so_categorias && !cat) return false;
      // 21/12 revisão: na rotina o teto da categoria conta sobre o dia planejado (como o de fralda)
      if (cat?.teto != null && (nCat.get(cat.nome) ?? 0) / (rotina ? Math.max(t, totalDoDia()) : t) >= cat.teto / 100) return false;
      const preco = o.price_current ?? 0, marca = temMarca(R, tt);
      if (R.sem_marca_abaixo_de != null && preco < R.sem_marca_abaixo_de && !marca) return false;
      if (o.platform === "shopee") {
        if (R.teto_shopee != null && shopees / t >= R.teto_shopee / 100) return false;
        if (R.shopee_generico_abaixo_de != null && preco < R.shopee_generico_abaixo_de && !marca) {
          const pm = (o.promo_meta ?? {}) as Record<string, unknown>;
          if (!(Number(pm.rating ?? 0) >= 4.8 && vendidosNum(pm.vendidos) >= 1000)) return false;
        }
      }
    }
    if (o.platform === "magalu" && !magaluFresca.has(skuMagalu(o) ?? "")) return false;
    // 21/12 (Bruno): na geral das Maternas a Magalu sai só como cupom dos canais; produto solto não sai
    if (rotina && MAGALU_SO_CUPOM && o.platform === "magalu" && o.kind !== "cupom") return false;
    // 15/Dez (Garimpeira, Bruno: "ajusta no que vamos ganhar mais, corta ou coloca teto no que não converte"):
    // na geral das Maternas, Magalu sai (64 posts em dezembro, R$ 3 de comissão; desde set R$ 318 no total) e
    // Amazon acima de R$ 200 só fralda (desde set nenhuma unidade vendida acima de R$ 200 na Amazon; cadeirinha,
    // carrinho, câmera e air fryer da Amazon só ocupavam vaga). Bebê caro segue no ML, onde R$ 200+ é ~40% da comissão.
    if (maternas && (c.categoria ?? "geral") === "geral" && o.kind !== "cupom") {
      // 16/12 (Bruno: "pode sim"): Magalu volta pra geral com o link do app (onelink), que era o da equipe
      if (amazonCaraNaGeral(o)) return false;
    }
    return true;
  };
  // 25/Nov: Magalu só entra com leitura do Chrome fresca (o dispatcher recusa leitura de mais de 12h e o post se
  // perde); as que faltam ganham pedido de leitura (15 por rodada) e entram nas próximas rodadas.
  const skuMagalu = (o: Cand) => caminhoDaUrl(o.url ?? "")?.sku ?? null;
  const magaluFresca = new Set<string>();
  const candMagalu = [...poolCanal, ...poolCol].filter((o) => o.platform === "magalu");
  // 21/12 revisão: Magalu fora da geral na rotina, então não pede leitura (eram até 40 a cada 5 min no Chrome)
  if (candMagalu.length && !(rotina && MAGALU_SO_CUPOM)) {
    const skus = [...new Set(candMagalu.map(skuMagalu).filter(Boolean))] as string[];
    const { data: lidas } = await db.from("magalu_produtos").select("sku, disponivel")
      .in("sku", skus.slice(0, 300)).eq("status", "ok").gte("lido_em", new Date(Date.now() - 10 * 3600_000).toISOString());
    for (const l of (lidas ?? []) as { sku: string; disponivel: boolean | null }[]) if (l.disponivel !== false) magaluFresca.add(l.sku);
    for (const o of candMagalu.filter((x) => !magaluFresca.has(skuMagalu(x) ?? "")).slice(0, 40)) { // 26/11 (Bruno: "da magazine não dá pra puxar mais?"): 15 > 40 leituras por rodada
      const cm = caminhoDaUrl(o.url ?? "");
      if (cm) await pedirLeituraMagalu(db, cm.sku, cm.caminho);
    }
  }
  const pega = (pred: (o: Cand) => boolean): Cand | null => {
    // data dupla: alterna Telegram e coletores (quem tem menos posts hoje vai primeiro)
    const ordem = dupla && nAuto < nTele ? [poolCol, poolCanal] : [poolCanal, poolCol];
    for (const pool of ordem) {
      const geekCheio = nGeek / Math.max(total, 1) >= META_GEEK_1111;
      const i = pool.findIndex((o) => daLoja(o) && pred(o) && permitido(o) && !jaFoi(o) && !(o.geek && geekCheio));
      if (i >= 0) return pool.splice(i, 1)[0];
    }
    return null;
  };
  for (let k = 0; k < n; k++) {
    const t = Math.max(total, 1);
    let o: Cand | null = null;
    // 21/12 revisão: às 8h a rotina não abre com aviso de cupom (a equipe abria o dia com fralda da Amazon)
    if (nCupons / t < metaCupom && !(rotina && horaBrt() === 8)) {
      const atrasadas = rotina ? lojasAtrasadas(naHora) : null;
      const i = poolCupom.findIndex((x) => (x.title == null || !jaFoi(x)) && !(comTetos && x.platform === "ml" && uso.cupomMlHora >= MAX_CUPOM_ML_HORA) && (!atrasadas || atrasadas.includes(lojaRotina(x) as LojaRotina)));
      if (i >= 0) { o = poolCupom.splice(i, 1)[0]; nCupons++; }
    }
    // 21/12 rotina do dia: a hora escolhe a loja (mais atrasada primeiro) e a cadeia de sempre escolhe o produto dela.
    // Shopee: campeão (já vendeu) primeiro, sem esperar a meta de campeão (Bruno 21/12: "vamos começar pelos campeões").
    // 8h: Amazon começa pela fralda, como a equipe (69% dos posts das 8h eram fralda).
    const cadeia = (): Cand | null => {
      let o: Cand | null = null;
      if (lojaFiltro === "shopee") { const i = poolCampeao.findIndex((x) => daLoja(x) && !jaFoi(x) && permitido(x)); if (i >= 0) { o = poolCampeao.splice(i, 1)[0]; nCampeoes++; } }
      if (!o && lojaFiltro === "amazon" && brtHour() === 8) o = pega((x) => isFralda(x.title));
      // 27/12: no ML, oferta dos canais ou com cupom primeiro; depois as famílias que vendiam, espalhadas pelo dia
      if (!o && lojaFiltro === "ml") {
        o = pega((x) => x.source === "telegram" || !!x.coupon_code);
        const { ini, fim } = janelaRotina(), util = totalDoDia() > 40;
        const parte = Math.min(1, Math.max(0, (horaBrt() + 1 - ini) / (fim - ini)));
        if (!o) for (const v of ML_VOLTA) {
          if ((nVolta.get(v.nome) ?? 0) >= Math.ceil((util ? v.util : v.fds) * parte)) continue;
          o = pega(v.serve); if (o) break;
        }
      }
      if (!o && poolCampeao.length && nCampeoes / t < META_CAMPEAO) {
        const i = poolCampeao.findIndex((x) => daLoja(x) && !jaFoi(x) && permitido(x)); // 12/Nov: teto de fralda vale pro campeão também
        if (i >= 0) { o = poolCampeao.splice(i, 1)[0]; nCampeoes++; }
      }
      if (!o && nGadget < Math.ceil(t / GADGET_A_CADA)) {
        // tipo novo primeiro (Maternas, depois Geek); só repete tipo se não tiver nenhum outro
        const novo = (x: Cand) => ehGadget(x.title) && !tiposGadget.has(tipoGadget(x.title));
        o = pega(novo);
        if (!o) { const i = poolGadgetGeek.findIndex((x) => daLoja(x) && !jaFoi(x) && novo(x) && !amazonCaraNaGeral(x) && !nasalCheio(x)); if (i >= 0) o = poolGadgetGeek.splice(i, 1)[0]; }
        if (!o) o = pega((x) => ehGadget(x.title));
        if (!o) { const i = poolGadgetGeek.findIndex((x) => daLoja(x) && !jaFoi(x) && !amazonCaraNaGeral(x) && !nasalCheio(x)); if (i >= 0) o = poolGadgetGeek.splice(i, 1)[0]; }
        if (o) tiposGadget.add(tipoGadget(o.title));
      }
      if (!o && R?.meta_lojas) {
        const atras = Object.entries(R.meta_lojas).map(([g, m]) => [g, (nLoja.get(g) ?? 0) / t - m / 100] as [string, number]).filter(([, d]) => d < 0).sort((x, y) => x[1] - y[1]);
        for (const [g] of atras) { o = pega((x) => grupoLoja(x) === g && (x.price_current ?? 0) > 0 && (x.price_current ?? 0) <= 250); if (o) break; } // até R$ 250 (mediana dos concorrentes ~R$ 60)
      }
      if (!o && R) {
        // categoria mais atrasada na cota primeiro; dentro dela, faixa de preço, desconto mínimo, marca e variação
        const ordem = R.categorias.filter((k) => k.meta > 0).map((k) => [k, (nCat.get(k.nome) ?? 0) / t - k.meta / 100] as [CategoriaRegra, number]).filter(([, d]) => d < 0).sort((a, b) => a[1] - b[1]);
        for (const [k] of ordem) {
          const daCat = (x: Cand) => {
            if (categoriaDe(R, x)?.nome !== k.nome) return false;
            const p = x.price_current ?? 0;
            if (k.preco_min != null && p < k.preco_min) return false;
            if (k.preco_max != null && p > k.preco_max) return false;
            if (k.desconto_min != null) { const d = x.discount_pct ?? (x.price_original && p ? Math.round((1 - p / x.price_original) * 100) : 0); if (d < k.desconto_min) return false; }
            if (k.so_marca && !temMarca(R, x.title)) return false;
            if (k.variar && (nTipo.get(k.nome + ":" + (palavraQueCasou(k.palavras, x.title) ?? "")) ?? 0) >= 2) return false;
            return true;
          };
          o = (k.marca_primeiro || k.so_marca ? pega((x) => daCat(x) && temMarca(R, x.title)) : null) ?? (k.so_marca ? null : pega(daCat));
          if (o) break;
        }
      }
      if (!o && fraldas / t < META_FRALDA) o = pega((x) => isFralda(x.title));
      if (!o && nSaude / t < META_SAUDE) o = pega((x) => SAUDE.test(x.title || ""));
      if (!o && nLenco / t < META_LENCO) o = pega((x) => LENCO.test(x.title || ""));
      if (!o && mixBlack && nNatura / t < 0.08) o = pega((x) => ehNatura(x));
      if (!o && shopees / t < metaShopee) o = pega((x) => x.platform === "shopee");
      if (!o && magalus / t < (mixBlack ? 0.12 : metaMagalu(c.perfil_id))) o = pega((x) => x.platform === "magalu");
      if (!o && mls / t < metaMl && nMlCaro / t < META_ML_CARO) o = pega(ehMlCaro);
      if (!o && maternas && mls / t < metaMl && nMlBasico / t < META_ML_BASICO) o = pega(ehMlBasico);
      if (!o && mls / t < metaMl) o = pega((x) => x.platform === "ml");
      if (!o && amazons / t < metaAmazon) o = pega((x) => x.platform === "amazon");
      if (!o) {
        if (dupla) o = pega(() => true); // canal (maior desconto) antes dos coletores
        else o = pega((x) => x.platform !== "amazon" && x.platform !== "ml") ?? pega(() => true); // o resto: Shopee
      }
      return o;
    };
    if (!o && rotina) {
      // 21/12 revisão: hora completa > a fila já se abastece pra próxima hora (antes caía no mix antigo e a sobra
      // de ML/Natura entrava na hora seguinte, ex.: na hora da Shopee)
      const atr = lojasAtrasadas(naHora);
      const lojas = atr.length ? atr : lojasDaProximaHora(naHora, naFila);
      for (const l of lojas) { lojaFiltro = l; o = cadeia(); if (o) break; }
      lojaFiltro = null;
      // sem estoque de nenhuma loja da hora: a vaga passa pra outra loja (só quando a hora ainda deve post)
      if (!o && !atr.length) break;
    }
    if (!o) o = cadeia();
    if (!o) break;
    escolhidos.push(o);
    if (o.kind === "cupom" && o.platform === "ml") uso.cupomMlHora++; else if (o.kind !== "cupom" && ehAspiradorNasal(o.title)) uso.nasalDia++;
    usados.add(chaveProduto(o.title));
    if (maternas && o.kind !== "cupom") titulosHoje.push({ t: o.title, l: lojaRotina(o) });
    const pid = idOferta(o);
    if (pid) idsUsados.add(pid);
    if (o.source === "telegram") nTele++; else if (o.source === "auto") nAuto++;
    { const tt = o.title || ""; if (SAUDE.test(tt)) nSaude++; if (LENCO.test(tt)) nLenco++; if (ehAmamenta(tt)) nAmamenta++; if (BRINQUEDO.test(tt)) nBrinq++; if (ehGadget(tt)) nGadget++; contaCat(o); if (ehEquip(o)) { nEquip++; const k = tipoEquip(o.title); tiposEquip.set(k, (tiposEquip.get(k) ?? 0) + 1); } if (ehNatura(o)) nNatura++; if (ALIMENTA.test(tt)) nAlimenta++; if (SAUDE_APAR.test(tt)) nSaudeApar++; }
    { const g = grupoLoja(o); nLoja.set(g, (nLoja.get(g) ?? 0) + 1); }
    if (rotina) { const l = lojaRotina(o); naHora.set(l, (naHora.get(l) ?? 0) + 1); naFila.set(l, (naFila.get(l) ?? 0) + 1); }
    total++; if (isFralda(o.title)) fraldas++; if (ehFraldaBarata(o.title)) nFraldaBarata++; if (o.platform === "amazon") amazons++; if (o.platform === "ml") mls++; if (o.platform === "shopee") shopees++; if (o.platform === "magalu") magalus++;
    if (precoMl(o) > 200) { mlAcima200++; mlCaroHora++; if (precoMl(o) > 500) mlAcima500++; }
    if (ehMlCaro(o)) { nMlCaro++; const k = tipoCaro(o.title); tiposCaro.set(k, (tiposCaro.get(k) ?? 0) + 1); }
    if (ehMlBasico(o)) nMlBasico++;
    if (soMlProduto(o)) { const tt = o.title || ""; if (ML_SABAO.test(tt)) nMlSabao++; if (ML_POMADA.test(tt)) nMlPomada++; for (const v of ML_VOLTA) if (v.serve(o)) nVolta.set(v.nome, (nVolta.get(v.nome) ?? 0) + 1); }
    if (o.geek) nGeek++;
  }
  return escolhidos;
}

// ── Ofertas exclusivas (09/Nov) ──────────────────────────────────────────────────────────────────────────
// promo_meta.exclusiva = { inicio, fim, preco_promo, fonte }. Só posta dentro da janela (inicio ≤ agora < fim − 30 min).
// Amazon: só depois que o Amazon Refresh conferiu o preço já dentro da janela e ele bate com o da promoção (+5%).
// Teto por campanha/dia: Ofertas Maternas 10, Buscador Geek 15 (Bruno, 09/Nov). Entre uma exclusiva e outra, 20 min.
// 11/11 (Bruno: "das 6 da manhã até meia-noite", muita oferta e cupom): janela 6h–24h, teto do dia em dobro na
// geral e nos cupons, e o dobro de exclusivas. Só nesse dia; no 12 volta sozinho.
export { PERFIL_GEEK };
/** dia de "fritar" (11/11 e plantão com fritar, ex. Black 27/11): ritmo fixo, 25 exclusivas, geek pra mãe na geral */
export function ehDiaFritar(): boolean {
  return ehDia1111() || !!plantaoHoje()?.fritar;
}
export function ehDia1111(): boolean {
  const brt = new Date(Date.now() - 3 * 3600_000);
  return brt.getUTCMonth() === 10 && brt.getUTCDate() === 11;
}
// 25/Nov (planilha Hot Deals BF nos 4 perfis): fora das Maternas o teto vira ~30% do teto do grupo, até 15
// (Lar/Mãe 40/dia → 12; Brunotropolis Ofertas 20 → 6; Brunotropolis Canal 4 → 1), pra exclusiva não tomar o grupo pequeno.
const EXCLUSIVA_TETO = (c: AutoCampaign) => (c.perfil_id === PERFIL_MATERNAS ? (ehDiaFritar() ? 25 : 10) : Math.max(1, Math.min(15, Math.round(c.auto_daily_cap * 0.3))));
const EXCLUSIVA_GAP_MS = 20 * 60_000;
const EXCLUSIVA_FIM_MARGEM_MS = 30 * 60_000;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function exclusivaNoAr(o: any, agora = Date.now()): boolean {
  const ex = o?.promo_meta?.exclusiva;
  if (!ex) return false;
  const ini = ex.inicio ? new Date(ex.inicio).getTime() : 0;
  const fim = ex.fim ? new Date(ex.fim).getTime() : Infinity;
  if (!(agora >= ini && agora < fim - EXCLUSIVA_FIM_MARGEM_MS)) return false;
  if (o.promo_meta?.esgotado) return false;
  if (o.platform === "amazon" && ex.preco_promo) {
    const conferido = new Date(o.promo_meta?.checked_at ?? 0).getTime();
    if (!(conferido >= ini && agora - conferido < 3 * 3600_000)) return false; // preço conferido já dentro da janela
    if (o.price_current == null || o.price_current > ex.preco_promo * 1.05) return false; // promoção ainda não está no ar
  }
  return true;
}

// 21/12 noite (Bruno: "a ideia era postar cupom da magalu quando aparecesse nos canais, e vincular o produto que é
// permitido"; "quero os dois ajustes da natura e magalu funcionando"). Cupom da Magalu que chegou dos canais nas últimas
// 6h, com valor e compra mínima de até R$ 150 (dezembro: SAUDADE30 = R$ 30 em R$ 99; os de R$ 100 em R$ 1.000 ficam de
// fora), vira UM post de produto: produto de mãe permitido, vendido e entregue pela Magalu, com preço lido na loja nas
// últimas 10h entre o mínimo do cupom e R$ 200. Sai na geral das Maternas furando a fila, com o código e o preço com o
// cupom. Cada código sai 1 vez. Sem produto com leitura fresca, pede leitura e tenta no próximo minuto (até 6h).
export const MAGALU_CUPOM_MIN_MAX = 150;
const BASICO_MAGALU = /fralda|len[cç]o|sab[aã]o|lava roupas|amaciante|pomada|algod[aã]o/i;
export function regraCupomMagalu(t: string): { valor: number | null; pct: number | null; min: number } | null {
  const s = (t || "").replace(/\s+/g, " ");
  const v = s.match(/R\$\s*(\d+(?:[.,]\d+)?)\s*(?:OFF\s*)?(?:de desconto\s*)?(?:em|nas?|para)?\s*(?:compras?\s*)?(?:acima de|a partir de|em)\s*R\$\s*(\d+(?:[.,]\d+)?)/i);
  if (v) return { valor: +v[1].replace(",", "."), pct: null, min: +v[2].replace(",", ".") };
  const p = s.match(/(\d{1,2})\s*%\s*(?:OFF\s*)?(?:em|nas?)?\s*(?:compras?\s*)?(?:acima de|a partir de|em)\s*R\$\s*(\d+(?:[.,]\d+)?)/i);
  if (p) return { valor: null, pct: +p[1], min: +p[2].replace(",", ".") };
  return null;
}

type CupomMagalu = { code: string; valor: number | null; pct: number | null; min: number; em: string };
// 21/12 (Bruno: "vamos disparar então esses avisos de cupons como a equipe fazia?"). Equipe (export do grupo #5,
// 11/02 a 16/10): 450 avisos de cupom do ML, 2,8 por dia nos dias com aviso, metade às 9h; o modelo principal (283)
// junta os códigos do dia num post só, cada um com a regra e o link ("Na lista:"); 103 de 153 dias tiveram 2 listas.
// Aqui: às 9h e às 13h, os códigos do ML dos canais ainda não postados hoje (mesmo filtro do aviso de cupom: das
// últimas 3h, válidos, sem esgotado), de 2 a 6 por lista. Com 1 só, segue o aviso avulso de sempre. Os códigos da
// lista contam como usados no dia (não repetem avulsos). Conta como post do ML na grade da hora.
// 31/12 (Bruno: "da ok na ofertas"): no máx. 2 avisos de cupom do ML por hora na geral das Maternas (avulso ou lista;
// às 9h de 31/12 foram 2 listas nas 4 vagas do ML) e no máx. 1 aspirador nasal por dia (30/12 saíram 3).
const MAX_CUPOM_ML_HORA = 2, MAX_NASAL_DIA = 1;
const NASAL = /\b(?:aspirador|sugador)\b.{0,40}\b(?:nasal|nariz|narinas?|secre[cç])|nosefrida/i;
export const ehAspiradorNasal = (t: string | null | undefined) => NASAL.test(t || "");
export async function usoDosTetos(db: DB, c: AutoCampaign, dayStart: string): Promise<{ cupomMlHora: number; nasalDia: number }> {
  // 12h antes do dia: pega também o que ficou na fila de ontem e sai hoje
  const { data, error } = await db.from("publication_queue").select("status, published_at, offer:offers(kind, platform, title)")
    .contains("campaign_ids", [c.id]).in("status", ["pending", "publishing", "published"])
    .gte("created_at", new Date(new Date(dayStart).getTime() - 12 * 3600_000).toISOString()).limit(500);
  if (error) return { cupomMlHora: MAX_CUPOM_ML_HORA, nasalDia: MAX_NASAL_DIA }; // sem leitura, não arrisca passar do teto
  const h0 = inicioDaHora();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const l = ((data ?? []) as any[]).filter((r) => r.offer);
  return {
    cupomMlHora: l.filter((r) => r.offer.kind === "cupom" && r.offer.platform === "ml" && contaNaHora(r, h0)).length,
    nasalDia: l.filter((r) => r.offer.kind !== "cupom" && ehAspiradorNasal(r.offer.title) && (r.status !== "published" || (r.published_at ?? "") >= dayStart)).length,
  };
}

async function listaCuponsMl(db: DB, c: AutoCampaign, dayStart: string): Promise<string> {
  const h = horaBrt();
  if (h !== 9 && h !== 13) return "fora da hora";
  const dia = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const ref = `lista_cupons_ml_${dia}_${h}`;
  const { data: ja } = await db.from("offers").select("id").eq("source_ref", ref).limit(1);
  if (ja?.length) return "já tem";
  if ((await usoDosTetos(db, c, dayStart)).cupomMlHora >= MAX_CUPOM_ML_HORA) return "já saíram 2 avisos do ML na hora";
  // 22/12 (Bruno: "quero, manda ver"): a lista é o resumo da equipe (repetia às 9h e 13h os códigos do dia, mesmo os
  // que já tinham saído avulsos). Junta os códigos válidos do ML das últimas 6h: cupom avulso dos canais e os códigos
  // da página de cupons (item com código). Fora: código morto/esgotando e cupom vencido. Era: escolherPorCategoria,
  // que tirava código já usado e olhava 3h (às 9h e 13h de 22/12 sobrou 1 código e a lista não saiu).
  const { data: ofs } = await db.from("offers").select("id, title, extra_text, coupon_code, coupon_meta, platform, affiliate_url, image_url, created_at, expires_at, source_ref")
    .eq("perfil_id", c.perfil_id!).eq("kind", "cupom").in("source", ["telegram", "auto", "whatsapp"]).not("affiliate_url", "is", null)
    .gte("created_at", new Date(Date.now() - 6 * 3600_000).toISOString()).order("created_at", { ascending: false }).limit(200);
  const MORTO = /esgotad|encerrad|acabou|expirad|n[aã]o (est[aá] )?funciona/i;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ml = ((ofs ?? []) as any[]).filter((o) => (o.coupon_meta?.loja ?? o.platform) === "ml" && !String(o.source_ref ?? "").startsWith("lista_cupons_ml")
    && !(o.expires_at && new Date(o.expires_at).getTime() < Date.now()));
  const mortos = new Set<string>();
  for (const o of ml) {
    if (Array.isArray(o.coupon_meta?.lista)) { for (const it of o.coupon_meta.lista) if (it?.codigo && MORTO.test(`${it.aviso ?? ""}`)) mortos.add(String(it.codigo).toUpperCase()); continue; }
    if (MORTO.test(`${o.title} ${o.extra_text ?? ""} ${o.coupon_meta?.regra ?? ""}`)) for (const k of (o.coupon_meta?.codes?.length ? o.coupon_meta.codes : [o.coupon_code])) if (k) mortos.add(String(k).toUpperCase());
  }
  // 24/12 (Bruno: "quero que ajuste sim"): código que já saiu hoje na campanha, ou já está na fila, não entra na lista
  // (às 9h41 a lista repetiu os 2 códigos do aviso das 9h07). Era: repetir de propósito os do dia, desde 22/12.
  const { data: feitos } = await db.from("publication_queue").select("offer:offers!inner(kind, coupon_code, coupon_meta)")
    .contains("campaign_ids", [c.id]).in("status", ["pending", "publishing", "published"]).eq("offer.kind", "cupom")
    .gte("created_at", dayStart).limit(200);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const { offer: f } of (feitos ?? []) as any[])
    for (const k of [f?.coupon_code, ...(f?.coupon_meta?.codes ?? []), ...(Array.isArray(f?.coupon_meta?.lista) ? f.coupon_meta.lista.map((it: { codigo?: string }) => it?.codigo) : [])])
      if (k) mortos.add(String(k).toUpperCase());
  if (c.perfil_id === PERFIL_MATERNAS) for (const k of await codigosDeCategoria(db)) if (k.startsWith("ml:")) mortos.add(k.slice(3));
  const TEM_MINIMO = /acima de|a partir de|m[ií]nim|compras? de|\bem R\$/i;
  const codes: string[] = [], regras: string[] = [], links: string[] = [];
  const add = (k: string, regra: string, link: string, daPagina = false, texto: string | null = null) => {
    const code = String(k).toUpperCase();
    // código já na lista sem regra certa: aproveita a de outro canal
    const j = codes.indexOf(code);
    // 27/12: ou troca a regra que não diz a compra mínima pela que diz (MELIOI saiu "10% OFF limite R$40", sem os R$ 159)
    if (j >= 0 && regra && (!regras[j] || (!TEM_MINIMO.test(regras[j]) && TEM_MINIMO.test(regra)))) regras[j] = regra;
    if (codes.length >= 6 || j >= 0 || mortos.has(code) || !(daPagina ? codigoDaPagina(code) : codigoComRegra(code, texto))) return;
    codes.push(code); regras.push(regra); links.push(link);
  };
  for (const o of ml) {
    if (Array.isArray(o.coupon_meta?.lista) && o.coupon_meta.lista.length) {
      for (const it of o.coupon_meta.lista) if (it?.codigo) add(it.codigo, [it.titulo, it.detalhe].filter(Boolean).join(", "), o.affiliate_url, true);
    } else {
      for (const k of (o.coupon_meta?.codes?.length ? o.coupon_meta.codes : o.coupon_code ? [o.coupon_code] : [])) add(k, regraDoCodigo(o, k), o.affiliate_url, false, o.coupon_meta?.regra);
    }
  }
  if (codes.length < 2) return "poucos do ML";
  // 30/12: a lista das 13h levou 4 códigos que os canais dizem valer só numa lista de produtos, sem avisar. Basta um canal
  // ter marcado (coupon_meta.selecionados) pra regra dizer.
  const soSelecionados = new Set<string>();
  for (const o of ml) if (o.coupon_meta?.selecionados) for (const k of (o.coupon_meta.codes ?? [])) soSelecionados.add(String(k).toUpperCase());
  codes.forEach((k, i) => { if (soSelecionados.has(k) && !/selecionad/i.test(regras[i] ?? "")) regras[i] = [regras[i], "só em produtos selecionados"].filter(Boolean).join(", "); });
  const { data: novo, error } = await db.from("offers").insert({
    source: "auto", source_ref: ref, kind: "cupom", platform: "ml", status: "queued", perfil_id: c.perfil_id,
    title: "Cupons Mercado Livre", url: links[0], affiliate_url: links[0], image_url: ml.find((o) => o.image_url)?.image_url ?? null,
    coupon_code: codes[0], coupon_meta: { loja: "ml", codes, regras, links, origem: ml.map((o) => o.id) },
    expires_at: new Date(Date.now() + 4 * 3600_000).toISOString(),
  }).select("id").single();
  if (error || !novo) return "erro: " + (error?.message ?? "sem id");
  const { data: primeiro } = await db.from("publication_queue").select("position")
    .in("status", ["pending", "publishing"]).order("position", { ascending: true }).limit(1).maybeSingle();
  const { error: e2 } = await db.from("publication_queue").insert({ offer_id: novo.id, campaign_ids: [c.id], position: ((primeiro?.position ?? 1) as number) - 1, status: "pending", created_by: null });
  return e2 ? "erro fila: " + e2.message : "ok";
}

async function magaluComCupom(db: DB, c: AutoCampaign): Promise<string> {
  const { data: cups } = await db.from("offers").select("coupon_code, coupon_meta, title, extra_text, created_at")
    .eq("kind", "cupom").eq("platform", "magalu").eq("perfil_id", c.perfil_id!)
    .gte("created_at", new Date(Date.now() - 6 * 3600_000).toISOString()).order("created_at", { ascending: false }).limit(20);
  const vistos = new Set<string>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const cp of (cups ?? []) as any[]) {
    const meta = (cp.coupon_meta ?? {}) as { codes?: string[]; regra?: string };
    const textos = `${cp.title ?? ""}\n${meta.regra ?? ""}\n${cp.extra_text ?? ""}`;
    const codes = [...new Set([cp.coupon_code, ...(meta.codes ?? [])].filter(Boolean).map((x: string) => x.toUpperCase()))];
    for (const code of codes) {
      if (vistos.has(code)) continue;
      vistos.add(code);
      // regra da linha do código (o canal às vezes junta "R$100 em R$1000 - INFLU100 / R$200 em R$2000 - INFLU200")
      const linha = textos.split(/\n|\s\/\s/).find((l) => l.toUpperCase().includes(code)) ?? textos;
      const r = regraCupomMagalu(linha) ?? regraCupomMagalu(textos);
      if (!r || r.min > MAGALU_CUPOM_MIN_MAX || r.min < 10) continue;
      const { count: usado } = await db.from("offers").select("id", { count: "exact", head: true }).eq("promo_meta->cupom_magalu->>code", code);
      if (usado) continue;
      const { data: prods } = await db.from("offers").select("id, title, url, affiliate_url, price_current, extra_text, promo_meta, platform, kind, source")
        .eq("perfil_id", c.perfil_id!).eq("status", "draft").eq("kind", "produto").eq("platform", "magalu")
        .not("image_url", "is", null).not("affiliate_url", "is", null)
        .gte("created_at", new Date(Date.now() - 30 * 86400_000).toISOString()).limit(500);
      const bloq = await carregarBloqueios(db);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const cand = ((prods ?? []) as any[]).filter((o) => {
        const seller = (String(o.url ?? "").match(/[?&]seller_id=([^&#]+)/) || [])[1];
        return (!seller || seller === "magazineluiza") && !foraDoPerfil(c.perfil_id, o.title) && !motivoBloqueio(bloq, c.perfil_id, o)
          && (o.price_current ?? 0) >= r.min * 0.9 && (o.price_current ?? 0) <= 220;
      });
      if (!cand.length) continue;
      const skus = cand.map((o) => caminhoDaUrl(o.url ?? "")?.sku).filter(Boolean) as string[];
      const { data: lidas } = await db.from("magalu_produtos").select("sku, preco, disponivel")
        .in("sku", skus).eq("status", "ok").gte("lido_em", new Date(Date.now() - 10 * 3600_000).toISOString());
      const ok = new Map<string, number>();
      for (const l of (lidas ?? []) as { sku: string; preco: number | null; disponivel: boolean | null }[])
        if (l.disponivel !== false && l.preco && l.preco >= r.min && l.preco <= 200) ok.set(l.sku, l.preco);
      const comLeitura = cand.map((o) => ({ o, preco: ok.get(caminhoDaUrl(o.url ?? "")?.sku ?? "") })).filter((x) => x.preco)
        // básico da mãe primeiro (fralda, lenço, sabão, pomada; fórmula e mamadeira não, Lei 11.265), depois o mais perto do mínimo
        .sort((a, b) => (Number(!BASICO_MAGALU.test(a.o.title ?? "")) - Number(!BASICO_MAGALU.test(b.o.title ?? ""))) || (a.preco as number) - (b.preco as number));
      if (!comLeitura.length) {
        for (const o of cand.slice(0, 10)) { const cm = caminhoDaUrl(o.url ?? ""); if (cm) await pedirLeituraMagalu(db, cm.sku, cm.caminho); }
        return "esperando leitura";
      }
      const { o, preco } = comLeitura[0];
      const cupom: CupomMagalu = { code, valor: r.valor, pct: r.pct, min: r.min, em: cp.created_at };
      await db.from("offers").update({ price_current: preco, promo_meta: { ...(o.promo_meta ?? {}), cupom_magalu: cupom } }).eq("id", o.id);
      const { data: primeiro } = await db.from("publication_queue").select("position")
        .in("status", ["pending", "publishing"]).order("position", { ascending: true }).limit(1).maybeSingle();
      const { error } = await db.from("publication_queue").insert({ offer_id: o.id, campaign_ids: [c.id], position: ((primeiro?.position ?? 1) as number) - 1, status: "pending", created_by: null });
      if (error) return "erro";
      await db.from("offers").update({ status: "queued" }).eq("id", o.id);
      return "ok";
    }
  }
  return "sem cupom";
}

/** lojas que ainda devem post na hora da rotina (pendentes + publicados desde o início da hora), igual ao escolherOfertas */
async function lojasLivresNaHora(db: DB, c: AutoCampaign, dayStart: string): Promise<LojaRotina[]> {
  const { data } = await db.from("publication_queue").select("status, published_at, offer:offers(platform, url, affiliate_url)")
    .contains("campaign_ids", [c.id]).gte("created_at", dayStart).limit(500);
  const h0 = inicioDaHora();
  const naHora = new Map<string, number>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const r of (data ?? []) as any[]) if (r.offer && contaNaHora(r, h0)) {
    const l = lojaRotina(r.offer); naHora.set(l, (naHora.get(l) ?? 0) + 1);
  }
  return lojasAtrasadas(naHora);
}

/** 24/12 (Bruno: "quero que ajuste sim"; às 8h saíram 6 da Amazon e nenhum do ML): a montada só entra se a Amazon ainda
 *  deve post na hora. Sem vaga, troca de lugar com um produto comum da Amazon que está na fila (ele volta pro estoque);
 *  sem ninguém pra trocar, espera o próximo minuto, até os 15 min dela. */
async function abrirVagaMontada(db: DB, c: AutoCampaign, dayStart: string, rotina: boolean): Promise<boolean> {
  if (!rotina || (await lojasLivresNaHora(db, c, dayStart)).includes("amazon")) return true;
  const { data } = await db.from("publication_queue").select("id, offer_id, campaign_ids, offer:offers(kind, platform, promo_meta)")
    .eq("status", "pending").is("created_by", null).is("scheduled_at", null).contains("campaign_ids", [c.id])
    .order("position", { ascending: false }).limit(50);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = ((data ?? []) as any[]).find((q) => q.campaign_ids?.length === 1 && q.offer?.kind === "produto" && q.offer.platform === "amazon"
    && !q.offer.promo_meta?.montada && !q.offer.promo_meta?.exclusiva);
  if (!t) return false;
  // só tira se ainda estiver esperando (o disparador pode ter pego no meio)
  const { data: fora } = await db.from("publication_queue").delete().eq("id", t.id).eq("status", "pending").select("id");
  if (!fora?.length) return false;
  await db.from("offers").update({ status: "draft" }).eq("id", t.offer_id);
  return true;
}
/** na frente de todos, mas atrás de outra montada que já espera (a mais nova passava na frente e a antiga vencia) */
async function posicaoMontada(db: DB, c: AutoCampaign): Promise<number> {
  const { data } = await db.from("publication_queue").select("position, campaign_ids, offer:offers(promo_meta)")
    .in("status", ["pending", "publishing"]).order("position", { ascending: true }).limit(200);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const l = (data ?? []) as any[];
  const mont = l.filter((q) => q.offer?.promo_meta?.montada && q.campaign_ids?.includes(c.id));
  return mont.length ? mont[mont.length - 1].position : (l[0]?.position ?? 1) - 1;
}

async function furarComExclusiva(db: DB, c: AutoCampaign, dayStart: string): Promise<string> {
  const { data: hoje } = await db
    .from("publication_queue")
    .select("status, created_at, published_at, offer:offers(kind, url, source_ref, affiliate_url, platform, title, promo_meta)")
    .contains("campaign_ids", [c.id])
    .gte("created_at", dayStart)
    .limit(500);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ex = ((hoje ?? []) as any[]).filter((r) => r.offer?.promo_meta?.exclusiva);
  if (ex.some((r) => r.status === "pending" || r.status === "publishing")) return "ja tem exclusiva na fila";
  if (ex.length >= EXCLUSIVA_TETO(c)) return "teto de exclusivas";
  const ultima = Math.max(0, ...ex.map((r) => new Date(r.created_at).getTime()));
  if (Date.now() - ultima < EXCLUSIVA_GAP_MS) return "intervalo";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const feitos = ((hoje ?? []) as any[]).map((r) => r.offer).filter(Boolean);
  const ids = new Set(feitos.map((o) => idOferta(o)).filter(Boolean));
  const nomes = new Set(feitos.map((o) => chaveProduto(o.title)));

  const { data: cands } = await db.from("offers")
    .select("id, title, url, source_ref, platform, price_current, price_original, promo_meta, extra_text")
    .eq("perfil_id", c.perfil_id!).eq("status", "draft").eq("kind", "produto")
    .not("image_url", "is", null).not("affiliate_url", "is", null)
    .not("promo_meta->exclusiva", "is", null)
    .limit(1000);
  const agora = Date.now();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bloqueios = await carregarBloqueios(db);
  const regrasEx = lerRegras(c.regras);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  // 26/Nov: exclusiva também respeita a regra do perfil e, nas Maternas, só fralda de marca forte (saiu Pom Pom como exclusiva)
  const vivos = ((cands ?? []) as any[]).filter((o) => exclusivaNoAr(o, agora) && !motivoBloqueio(bloqueios, c.perfil_id, o)
    && !foraDoPerfil(c.perfil_id, o.title) && !(c.perfil_id === PERFIL_MATERNAS && isFralda(o.title) && !FRALDA_BOA.test(o.title || ""))
    // 22/12 (Bruno: "ajusta então"): exclusiva também segue "Amazon acima de R$ 200 só fralda" na geral das Maternas
    // (saiu bebedouro Britânia de R$ 290 como exclusiva às 13h38)
    && !(c.perfil_id === PERFIL_MATERNAS && (c.categoria ?? "geral") === "geral" && o.platform === "amazon" && (o.price_current ?? 0) > 200 && !isFralda(o.title || ""))
    && !(regrasEx?.so_categorias && !categoriaDe(regrasEx, o))
    && !(idOferta(o) && ids.has(idOferta(o))) && !nomes.has(chaveProduto(o.title))
    && !(c.perfil_id === PERFIL_MATERNAS && feitos.some((x) => x.kind !== "cupom" && lojaRotina(x) !== lojaRotina(o) && mesmoProduto(x.title, o.title))));
  if (c.perfil_id === PERFIL_MATERNAS && (c.categoria ?? "geral") === "geral" && vivos.some((o) => ehAspiradorNasal(o.title))
    && (await usoDosTetos(db, c, dayStart)).nasalDia >= MAX_NASAL_DIA) vivos.splice(0, vivos.length, ...vivos.filter((o) => !ehAspiradorNasal(o.title)));
  if (!vivos.length) return "sem exclusiva no ar";
  // 22/12 (pente das 9h46: 5 exclusivas da Amazon furaram a grade e o ML das 8h e 9h ficou sem produto): na rotina a
  // exclusiva só entra se a loja dela ainda deve post na hora (mesma conta do escolherOfertas)
  if (usaRotina(c)) {
    const h0 = inicioDaHora();
    const naHora = new Map<string, number>();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of (hoje ?? []) as any[]) if (r.offer && contaNaHora(r, h0)) {
      const l = lojaRotina(r.offer); naHora.set(l, (naHora.get(l) ?? 0) + 1);
    }
    const livres = lojasAtrasadas(naHora);
    const cabe = vivos.filter((o) => livres.includes(lojaRotina(o) as LojaRotina));
    if (!cabe.length) return "exclusiva sem vaga na grade da hora";
    vivos.splice(0, vivos.length, ...cabe);
  }
  // janela recém-aberta primeiro (é a "antecipada"), depois maior desconto
  const recem = (o: { promo_meta: { exclusiva: { inicio?: string } } }) => agora - new Date(o.promo_meta.exclusiva.inicio ?? 0).getTime() < 3 * 3600_000 ? 1 : 0;
  vivos.sort((a, b) => recem(b) - recem(a) || desconto(b) - desconto(a));
  const o = vivos[0];
  const { data: primeiro } = await db.from("publication_queue").select("position")
    .in("status", ["pending", "publishing"]).order("position", { ascending: true }).limit(1).maybeSingle();
  const pos = ((primeiro?.position ?? 1) as number) - 1;
  const { error } = await db.from("publication_queue").insert({ offer_id: o.id, campaign_ids: [c.id], position: pos, status: "pending", created_by: null });
  if (error) return `insert falhou: ${error.message}`;
  await db.from("offers").update({ status: "queued" }).eq("id", o.id);
  return "ok";
}

export async function autoEnqueueAll(db: DB): Promise<AutoEnqueueResult> {
  const result: AutoEnqueueResult = { campaigns_checked: 0, enqueued: 0, skipped: [] };

  const { data: campaigns } = await db
    .from("campaigns")
    .select("id, name, perfil_id, auto_daily_cap, auto_window_start, auto_window_end, auto_buffer, categoria, niche, regras")
    .eq("is_active", true)
    .eq("auto_enqueue", true);

  // fim de semana: a geral fica em no máx. 30/dia (31/Out) — ver lib/fim-de-semana.ts
  const camps = ((campaigns ?? []) as AutoCampaign[]).map((c) => comPlantao({ ...c, auto_daily_cap: tetoDoDia(c) }))
    // 21/12 rotina do dia: teto e janela da geral das Maternas vêm da grade (dia útil 72, 8h às 20h; fim de semana 32, 9h às 20h)
    .map((c) => (usaRotina(c) ? { ...c, auto_daily_cap: totalDoDia(), auto_window_start: janelaRotina().ini, auto_window_end: janelaRotina().fim } : c));
  result.campaigns_checked = camps.length;

  const hour = brtHour();
  const dayStart = brtDayStartUtcIso();

  for (const c of camps) {
    if (ehDia1111() && c.perfil_id === PERFIL_MATERNAS) {
      c.auto_window_start = Math.min(c.auto_window_start, 6);
      c.auto_window_end = 24;
      if (["geral", "cupons"].includes(c.categoria ?? "geral")) c.auto_daily_cap = c.auto_daily_cap * 2;
      // fila com folga pra ter produto comum entre cupom/eletro/exclusiva (Bruno 11/11: "mesclar com os produtos padrões")
      if ((c.categoria ?? "geral") === "geral") c.auto_buffer = Math.max(c.auto_buffer ?? 6, 4);
    }
    // plantão "fritar" (27/11): mesma folga de fila do 11.11 na geral das Maternas (janela e teto vêm do comPlantao)
    if (!ehDia1111() && ehDiaFritar() && c.perfil_id === PERFIL_MATERNAS && (c.categoria ?? "geral") === "geral") c.auto_buffer = Math.max(c.auto_buffer ?? 6, 4);
    if (ehDia1111() && c.perfil_id === PERFIL_GEEK) {
      result.skipped.push({ campaign: c.name, reason: "11/11: Brunotropolis parado (Bruno)" });
      continue;
    }
    if (!c.perfil_id) {
      result.skipped.push({ campaign: c.name, reason: "sem perfil_id" });
      continue;
    }
    // Janela de horário (BRT)
    if (hour < c.auto_window_start || hour >= c.auto_window_end || emPausaPlantao(hour, c.perfil_id)) {
      result.skipped.push({ campaign: c.name, reason: `fora da janela (${hour}h BRT)` });
      continue;
    }

    // Teto do dia — só conta os automáticos (created_by null)
    const { count: autoToday } = await db
      .from("publication_queue")
      .select("id", { count: "exact", head: true })
      .eq("status", "published")
      .is("created_by", null)
      .contains("campaign_ids", [c.id])
      .gte("published_at", dayStart);
    if ((autoToday ?? 0) >= c.auto_daily_cap) {
      result.skipped.push({ campaign: c.name, reason: `teto atingido (${autoToday}/${c.auto_daily_cap})` });
      continue;
    }

    // Quantos itens automáticos já estão aguardando (lookahead atual).
    const { count: pendingAuto } = await db
      .from("publication_queue")
      .select("id", { count: "exact", head: true })
      .in("status", ["pending", "publishing"])
      .is("created_by", null)
      .contains("campaign_ids", [c.id])
      // 09/Nov: item agendado pro futuro (aviso do 11/11) não ocupa o buffer — travou as Maternas por ~50 min
      .or(`scheduled_at.is.null,scheduled_at.lte.${new Date().toISOString()}`);
    let pending = pendingAuto ?? 0;
    // 11/11 (Bruno: "mesclar com os produtos padrões"): na geral das Maternas o buffer conta só PRODUTO comum
    // (cupom fresco, exclusiva e eletro agendado furam a fila e enchiam o buffer — 9 cupons na fila, zero produto)
    let cuponsNaFila = 0;
    const maternasGeral1111 = ehDiaFritar() && c.perfil_id === PERFIL_MATERNAS && (c.categoria ?? "geral") === "geral";
    if (maternasGeral1111) {
      const { data: pend } = await db.from("publication_queue").select("scheduled_at, offer:offers(kind, promo_meta)")
        .in("status", ["pending", "publishing"]).is("created_by", null).contains("campaign_ids", [c.id]).limit(200);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const l = (pend ?? []) as any[];
      cuponsNaFila = l.filter((q) => q.offer?.kind === "cupom").length;
      pending = l.filter((q) => !q.scheduled_at && q.offer?.kind !== "cupom" && !q.offer?.promo_meta?.exclusiva).length;
    }
    const buffer = c.auto_buffer ?? 6;
    const today = autoToday ?? 0;

    // Enfileira até completar o buffer, sem furar o teto do dia:
    // (buffer - pendentes) limitado por (teto - publicados - pendentes).
    // Cupom com ANTECIPAÇÃO (27/Out, Bruno: "quero os cupons com antecipação, movimenta muito a conversão"):
    // cupom que chegou há ≤20 min fura a fila (entra na frente e sai no próximo post), mesmo com o buffer cheio.
    // Só Maternas (geral) e o grupo de Cupons; respeita o teto do dia; o mesmo código nunca sai 2x no dia.
    const cat0 = (c.categoria ?? "geral") as Categoria;
    const rotina0 = usaRotina(c);
    // Maternas: só de manhã (31/Out); grupo de Cupons: o dia todo; data dupla segue com cupom o dia todo
    // 26/11 (Bruno: cupom da Amazon esgota muito rápido, priorizar): na geral, depois das 11h, cupom fresco da Amazon segue furando
    const cupomTodos = cat0 === "cupons" || (cat0 === "geral" && (brtHour() < 11 || ehDataDupla()));
    const cupomAgora = cupomTodos || cat0 === "geral";
    if (cupomAgora && today + pending < c.auto_daily_cap && !(maternasGeral1111 && cuponsNaFila >= 2)) {
      const ids = await escolherPorCategoria(db, "cupons", c, cupomTodos ? 2 : 10, dayStart);
      if (ids.length) {
        let fq = db.from("offers").select("id, created_at, platform, url, affiliate_url").in("id", ids)
          .gte("created_at", new Date(Date.now() - 20 * 60_000).toISOString());
        if (!cupomTodos) fq = fq.or("platform.eq.amazon,coupon_meta->>prioridade.eq.true"); // relâmpago Amazon e cupom Natura/Avon também
        const { data: frescos } = await fq;
        const { data: primeiro } = await db.from("publication_queue").select("position")
          .in("status", ["pending", "publishing"]).order("position", { ascending: true }).limit(1).maybeSingle();
        let frente = ((primeiro?.position ?? 1) as number) - 1;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        // 21/12 (Bruno): Magalu na geral só com o cupom ligado ao produto permitido (#34, a construir); cupom solto
        // dela não sai (dezembro: CUPOMDIANUTELLA, LU350, INFLU100 em compra alta)
        // 22/12 (pente 10h42: cupom da Shopee furou às 10h, hora sem Shopee na grade): na rotina o cupom fresco só fura
        // se a loja dele ainda deve post na hora
        const livres = rotina0 ? await lojasLivresNaHora(db, c, dayStart) : null;
        const mlCheio = cat0 === "geral" && c.perfil_id === PERFIL_MATERNAS && (await usoDosTetos(db, c, dayStart)).cupomMlHora >= MAX_CUPOM_ML_HORA;
        for (const f of ((frescos ?? []) as any[]).filter((x) => !(rotina0 && MAGALU_SO_CUPOM && x.platform === "magalu")
          && !(mlCheio && x.platform === "ml")
          && (!livres || livres.includes(lojaRotina(x) as LojaRotina))).slice(0, 1)) {
          const { error } = await db.from("publication_queue").insert({ offer_id: f.id, campaign_ids: [c.id], position: frente--, status: "pending", created_by: null });
          if (!error) {
            if (cat0 === "geral") await db.from("offers").update({ status: "queued" }).eq("id", f.id);
            result.enqueued++;
            result.skipped.push({ campaign: c.name, reason: "cupom fresco furou a fila" });
          }
        }
      }
    }

    // 21/12 (Bruno: "vamos disparar esses avisos de cupons como a equipe fazia?"): lista de cupons do ML às 9h e às 13h
    if (cat0 === "geral" && rotina0 && c.perfil_id === PERFIL_MATERNAS && today + pending < c.auto_daily_cap) {
      if ((await listaCuponsMl(db, c, dayStart)) === "ok") { result.enqueued++; result.skipped.push({ campaign: c.name, reason: "lista de cupons do ML furou a fila" }); }
    }

    // 21/12 noite: Magalu na geral só assim, cupom dos canais ligado a um produto permitido (magaluComCupom)
    if (cat0 === "geral" && c.perfil_id === PERFIL_MATERNAS && MAGALU_SO_CUPOM && today + pending < c.auto_daily_cap) {
      if ((await magaluComCupom(db, c)) === "ok") { result.enqueued++; result.skipped.push({ campaign: c.name, reason: "cupom Magalu com produto furou a fila" }); }
    }

    // 21/12 noite (Bruno: "a oferta montada vindo do promocaozinha era para já estar pronta"; aprovada em 21/12 com
    // o teste do PEST25): oferta montada da Amazon que o Promoçãozinha postou há até 15 min fura a fila na geral das
    // Maternas (1 por vez). Conta como post da Amazon na grade da hora. Passou dos 15 min, não sai mais.
    if (cat0 === "geral" && c.perfil_id === PERFIL_MATERNAS && today + pending < c.auto_daily_cap) {
      const { data: mts } = await db.from("offers").select("id, title, promo_meta")
        .eq("perfil_id", c.perfil_id).eq("status", "draft").eq("kind", "produto").eq("platform", "amazon")
        .not("promo_meta->montada", "is", null).not("image_url", "is", null).not("affiliate_url", "is", null)
        .gte("created_at", new Date(Date.now() - MONTADA_MS).toISOString()).order("created_at", { ascending: true }).limit(5);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const m = ((mts ?? []) as any[]).find((x) => !foraDoPerfil(c.perfil_id, x.title));
      if (m && !(await abrirVagaMontada(db, c, dayStart, rotina0))) {
        result.skipped.push({ campaign: c.name, reason: "oferta montada esperando vaga da Amazon" });
      } else if (m) {
        const { error } = await db.from("publication_queue").insert({ offer_id: m.id, campaign_ids: [c.id], position: await posicaoMontada(db, c), status: "pending", created_by: null });
        if (!error) {
          await db.from("offers").update({ status: "queued" }).eq("id", m.id);
          result.enqueued++;
          result.skipped.push({ campaign: c.name, reason: "oferta montada furou a fila" });
        }
      }
    }

    // Oferta EXCLUSIVA (09/Nov, Bruno: "postadas rápidas e com chamada agressiva"): planilha da Amazon, comunidade
    // Amazon e canal de afiliados do ML. Fura a fila quando a janela dela abre, até o teto do dia por campanha.
    if (cat0 === "geral" && today + pending < c.auto_daily_cap) {
      const motivo = await furarComExclusiva(db, c, dayStart);
      if (motivo === "ok") {
        result.enqueued++;
        result.skipped.push({ campaign: c.name, reason: "exclusiva furou a fila" });
      }
    }

    const toEnqueue = Math.max(0, Math.min(buffer - pending, c.auto_daily_cap - today - pending));
    if (toEnqueue <= 0) {
      result.skipped.push({ campaign: c.name, reason: `buffer cheio (${pending} na fila, ${today}/${c.auto_daily_cap} hoje)` });
      continue;
    }

    // Campanha de categoria (fraldas/cupons/enxoval) escolhe pela regra dela — ver lib/auto-categorias.ts.
    // Geral: metas do mix (Amazon e fralda = melhor comissão) — ver escolherOfertas().
    const categoria = (c.categoria ?? "geral") as Categoria;
    const offers = categoria === "geral"
      ? await escolherOfertas(db, c, toEnqueue, dayStart)
      : (await escolherPorCategoria(db, categoria, c, toEnqueue, dayStart)).map((id) => ({ id }));
    if (!offers.length) {
      result.skipped.push({ campaign: c.name, reason: categoria === "geral" ? "sem draft pronto no perfil" : `sem oferta de ${categoria} agora` });
      continue;
    }

    // Próxima posição na fila.
    const { data: lastItem } = await db
      .from("publication_queue")
      .select("position")
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();
    let nextPosition = ((lastItem?.position ?? 0) as number) + 1;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const offer of offers as any[]) {
      const { error } = await db.from("publication_queue").insert({
        offer_id: offer.id,
        campaign_ids: [c.id],
        position: nextPosition++,
        status: "pending",
        created_by: null,
      });
      if (error) {
        result.skipped.push({ campaign: c.name, reason: `insert falhou: ${error.message}` });
        break;
      }
      // categoria não tira a oferta do pool do Ofertas Maternas (geral só pega status=draft)
      if (categoria === "geral") await db.from("offers").update({ status: "queued" }).eq("id", offer.id);
      result.enqueued++;
    }
  }

  return result;
}
