/**
 * Dispatcher — motor de publicação de ofertas.
 *
 * Fluxo (tick):
 *   1. Pra cada campanha ativa:
 *      a) Achou último envio bem-sucedido dela → passou >= timer_minutes desde então?
 *      b) Se sim, pega o item MAIS ANTIGO da fila (status=pending) que inclui essa campanha
 *         E que ainda não tem log de sucesso pra ela.
 *      c) Publica em todos os grupos habilitados dela. Canal:
 *         - Se o PERFIL da campanha tem waha_url → posta via WAHA (card com foto,
 *           endpoint /api/send/link-custom-preview), usando a copy do ai_prompt da campanha.
 *         - Senão → Evolution (texto + linkPreview), escolhendo telefone aleatório não-admin.
 *      d) Cada envio vira 1 linha em publication_log (success ou error).
 *      e) Se todas as campanhas do queue item já foram enviadas → marca queue como published.
 */

import { ehDia1111, ehDiaFritar, PERFIL_GEEK } from "./auto-enqueue";
import { conferirPrecoAntesDePostar } from "@/lib/conferir-preco";
import { CONFERIR_LINK_LIGADO, conferirLink } from "@/lib/conferir-link";
import { filtroGoogle } from "@/lib/filtro-google";
import { carregarBloqueios, motivoBloqueio } from "@/lib/bloqueados";
import { CODIGO_MORTO } from "@/lib/auto-categorias";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildCouponCaption, buildMaternityCaption, isFralda, REGRA_SEM_PROMESSA, type PromoMeta } from "@/lib/caption";
import { loadCuponsDoDia, melhorCupom, cupomNaturaInfo } from "@/lib/cupom-do-dia";
import { CAMPANHA_CODIGO, LNKS_ETIQUETA, codigoCampanha, comGrupo, grupoNoLnks, linkDaLoja, linkLnks, lojaDoLink, marcaGrupo, nomeDaLoja, corDaLoja } from "@/lib/encurtar";
import { intervaloFimDeSemana } from "@/lib/fim-de-semana";
import { usaRotina, devidoAteAgora, inicioDaHora, janelaRotina } from "@/lib/rotina";
import { comPlantao, emPausaPlantao } from "@/lib/plantao";

const EVO_URL = process.env.EVOLUTION_API_URL!;
const EVO_KEY = process.env.EVOLUTION_API_KEY!;
const WAHA_KEY = process.env.WAHA_OFERTAS_API_KEY || process.env.WAHA_API_KEY || "";
// Canal do Telegram (28/Out): linha em campaign_groups com group_jid "tg:@canal", sai pelo bot @asofertasmaternas_bot
const TG_TOKEN = process.env.TELEGRAM_BOT_OFERTAS || "";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = SupabaseClient<any>;

interface Campaign {
  id: string;
  name: string;
  timer_minutes: number;
  ai_prompt?: string | null;
  perfil_id?: string | null;
  categoria?: string | null;
  auto_window_start?: number | null;
  auto_window_end?: number | null;
}
interface PerfilWaha {
  waha_url: string;
  waha_session: string;
  /** outros servidores WAHA do perfil (perfis.waha_urls) — revezam por post com o waha_url */
  waha_urls: string[];
}
interface Offer {
  id: string;
  title: string | null;
  affiliate_url: string | null;
  url: string;
  image_url: string | null;
  ai_caption: string | null;
  extra_text: string | null;
  price_current: number | null;
  price_original: number | null;
  discount_pct: number | null;
  kind?: string | null;
  coupon_code?: string | null;
  coupon_meta?: { codes?: string[]; loja?: string; regra?: string } | null;
  promo_meta?: PromoMeta | null;
  platform?: string | null;
  cupom_dia?: { code: string; regra: string; pct?: number | null } | null;
}
interface QueueItem {
  id: string;
  offer_id: string;
  campaign_ids: string[];
  /** 29/12: início do envio (o post conta na hora em que começa) */
  published_at?: string | null;
}
interface Phone {
  id: string;
  phone_number: string;
  evolution_instance_id: string;
}
interface Group {
  id: string;
  group_jid: string;
  group_name: string;
  /** servidor WAHA fixo do grupo (divisão dos grupos entre os números); null = qualquer um */
  waha_url?: string | null;
}

// Intervalo entre um envio e o próximo (aleatório, ms) — só no caminho Evolution (fila única).
const GAP_MIN_MS = 1500;
const GAP_MAX_MS = 3000;
// WAHA (26/Out, Bruno "manda ver" na opção moderada): os números mandam AO MESMO TEMPO, cada um nos seus grupos,
// com 4–6s entre os PRÓPRIOS envios. Antes: fila única intercalada (1,5–3s entre envios = cada número a cada
// ~10s) → post levava ~10 min pros 170 grupos; agora ~5 min com 3 números (e cai mais com chip novo).
// 08/12 (Bruno: "podemos espaçar um pouco o envio", depois do rate-overlimit nos 3 números às 10h36): 2,5–4s > 4–6s
// (~1 msg a cada 7s por número; post da geral ~7 min) e o número que levar rate-overlimit respira 30s antes do próximo grupo.
const GAP_NUMERO_MIN_MS = 4000; // + ~2s do próprio envio do cartão = ~1 msg a cada 5s por número (medido 26/10: 4–6s dava 6,9 min)
const GAP_NUMERO_MAX_MS = 6000;
const PAUSA_RATE_LIMIT_MS = 30_000;
// Aviso de "rate-overlimit" vai pro WhatsApp do Bruno (só avisa, não pausa — decisão 19/Out)
const ALERTA_CHAT = "554184302127@c.us";

// ─────────────────────────────────────────────────────────────────────────────
// Helpers de legenda
// ─────────────────────────────────────────────────────────────────────────────

function moneyBRL(v: number): string {
  return "R$ " + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Bloco de preço geek (fluxo antigo)
function priceBlockGeek(offer: Offer): string {
  const a = offer.price_current;
  if (a == null) return "";
  const o = offer.price_original;
  if (o != null && o > a) return `🏷️ Custa ~${moneyBRL(o)}~\n💰 POR *${moneyBRL(a)}*`;
  return `💰 POR *${moneyBRL(a)}*`;
}

// Linha curta de preço pra description do card
function priceLine(offer: Offer): string {
  const a = offer.price_current;
  if (a == null) return offer.title?.slice(0, 120) || "Oferta";
  const o = offer.price_original;
  // mesma trava da legenda: "de" com mais de 80% de desconto = dado ruim, não mostra
  return o != null && o > a && a / o >= 0.2 ? `💰 ${moneyBRL(a)} (de ${moneyBRL(o)})` : `💰 ${moneyBRL(a)}`;
}

// Chama a Claude Haiku com um prompt (ex: ai_prompt da campanha ou fallback geek).
async function callHaiku(prompt: string): Promise<string | null> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: "claude-haiku-4-5-20251001",
        max_tokens: 300,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!res.ok) return null;
    const j = await res.json();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const txt = ((j as any).content?.[0]?.text || "").trim();
    return txt || null;
  } catch {
    return null;
  }
}

// Copy pela copy do perfil/campanha (ai_prompt). Substitui {TITULO}/{PRECO}.
async function generateFromCampaignPrompt(offer: Offer, aiPrompt: string): Promise<string | null> {
  const nome = offer.title || "Produto";
  const preco = offer.price_current != null ? moneyBRL(offer.price_current) : "";
  let prompt = aiPrompt;
  if (prompt.includes("{TITULO}") || prompt.includes("{PRECO}")) {
    prompt = prompt.replace(/{TITULO}/g, nome).replace(/{PRECO}/g, preco);
  } else {
    prompt = `${aiPrompt}\n\nPRODUTO: ${nome}\nPREÇO: ${preco}`;
  }
  return callHaiku(`${prompt}\n\n${REGRA_SEM_PROMESSA}`);
}

// 26/11 (Bruno: "dividir o nome do produto mais curto e abaixo um pequeno descritivo"; o título longo aparece na
// miniatura e confunde). A IA separa 1x por oferta e fica guardado em promo_meta.nome_curto/detalhe.
// Ex.: "Carrinho Bebê Galzerano de Passeio" / "modelo Romano G22"; "Fralda Pampers" / "Confort Sec Tamanho P 50 Unidades".
export async function dividirTitulo(title: string): Promise<{ nome: string; detalhe: string | null } | null> {
  const prompt = `Separe o nome deste produto em duas partes para um post de ofertas no WhatsApp.
"nome": o que é + marca (+ linha principal, se for curta). Curto, até 6 palavras, como uma pessoa falaria. Primeira letra de cada palavra importante maiúscula.
"detalhe": o técnico que sobra e importa pra compra (modelo, tamanho, quantidade, cor, volume, voltagem). Até 60 caracteres, sem repetir o nome, sem inventar nada, sem preço. Se não sobrar nada útil, use "".
Use só palavras que estão no título. Exemplos:
"Carrinho de Bebê de Passeio Galzerano Romano G22 Preto" > {"nome":"Carrinho Bebê Galzerano de Passeio","detalhe":"modelo Romano G22, preto"}
"Lenço Umedecido Pampers Limpeza e Cuidado Kit com 12 pacotes" > {"nome":"Kit Lenço Umedecido Pampers","detalhe":"Limpeza e Cuidado do Bebê - 12 Pacotes"}
"Fralda Pampers Confort Sec P 50 unidades" > {"nome":"Fralda Pampers","detalhe":"Confort Sec Tamanho P 50 Unidades"}
Responda APENAS o JSON.
TÍTULO: ${title}`;
  const txt = await callHaiku(prompt);
  if (!txt) return null;
  try {
    const j = JSON.parse((txt.match(/\{[\s\S]*\}/) || [""])[0]);
    const nome = String(j.nome || "").replace(/[*_~]/g, "").trim();
    const detalhe = String(j.detalhe || "").replace(/[*_~]/g, "").trim();
    if (!nome || nome.length > 50 || nome.length >= title.trim().length) return null;
    return { nome, detalhe: detalhe && detalhe.length <= 80 && detalhe.toLowerCase() !== nome.toLowerCase() ? detalhe : null };
  } catch { return null; }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function garantirNomeCurto(db: DB, o: any): Promise<void> {
  const pm = (o.promo_meta || {}) as PromoMeta;
  if (pm.nome_curto || !o.title || o.title.trim().length <= 40) return; // título já curto: fica como está
  const r = await dividirTitulo(o.title.trim());
  if (!r) return;
  o.promo_meta = { ...pm, nome_curto: r.nome, detalhe: r.detalhe };
  await db.from("offers").update({ promo_meta: o.promo_meta }).eq("id", o.id);
}

// Copy geek (fallback quando não há ai_prompt).
async function generateCreativeLines(offer: Offer): Promise<string | null> {
  const nome = offer.title || "Produto";
  const preco = offer.price_current != null ? moneyBRL(offer.price_current) : "";
  const prompt = `Voce e um criador de anuncios para WhatsApp. Tom geek, inteligente e levemente irreverente.
Gere exatamente 2 linhas:
1. Titulo: emoji + nome do produto + impressao curta de quem testou
2. Copy: emoji + beneficio direto em frase curta e atual
Regras: Um emoji unico por linha, variando entre 🔥 ⚡ 🚀 🎧 🎯 🧠 💎 🎮 💡 🧩. Sem exageros. Retornar APENAS as 2 linhas.
PRODUTO: ${nome}
PRECO: ${preco}`;
  return callHaiku(prompt);
}

// Monta a legenda final. style 'maternity' usa a copy do ai_prompt + preço maternidade.
async function buildCaption(offer: Offer, campaign: Campaign, style: "maternity" | "geek"): Promise<string> {
  if (offer.kind === "cupom") return buildCouponCaption(offer);
  if (style === "maternity") {
    // padrão do grupo (lib/caption). Fralda usa o cabeçalho "OFERTAS DE FRALDAS 🚼" — não gasta IA.
    let creative: string | null = null;
    if (!isFralda(offer.title)) {
      creative = offer.ai_caption?.trim() || null;
      if (!creative && campaign.ai_prompt) creative = (await generateFromCampaignPrompt(offer, campaign.ai_prompt)) || null;
    }
    return buildMaternityCaption(offer, creative);
  }

  let creative = offer.ai_caption?.trim() || "";
  if (!creative) creative = (await generateCreativeLines(offer)) || "";
  if (!creative) creative = `🔥 ${offer.title || "Oferta imperdível"}`;
  const parts: string[] = [creative];
  const pb = priceBlockGeek(offer);
  if (pb) parts.push(pb);
  if (offer.extra_text) parts.push(offer.extra_text.trim());
  parts.push(`Compre aqui 👇\n${offer.affiliate_url || offer.url}`);
  return parts.join("\n\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// Envio — Evolution (texto + linkPreview) e WAHA (card custom com foto)
// ─────────────────────────────────────────────────────────────────────────────

async function sendTextEvolution(instance: string, jid: string, text: string) {
  const res = await fetch(`${EVO_URL}/message/sendText/${encodeURIComponent(instance)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: EVO_KEY },
    body: JSON.stringify({ number: jid, text, delay: 0, linkPreview: true }),
  });
  if (!res.ok) throw new Error(`Evolution ${res.status}: ${await res.text().catch(() => "")}`);
}

async function sendCardWaha(perfil: PerfilWaha, chatId: string, text: string, offer: Offer) {
  if (!WAHA_KEY) throw new Error("WAHA_OFERTAS_API_KEY não configurado");
  const url = offer.affiliate_url || offer.url;
  // 30/11 (Bruno: "colocar na thumb a parte escrita a plataforma que vem os produtos"): a loja escrita na linha de
  // baixo da miniatura (ex.: "Amazon · 💰 R$ 49,90"). Aviso não leva. Desfazer = tirar o prefixo `naLoja`.
  // 01/12 (Bruno): "🛒 🟠 AMAZON", só a loja, sem preço (cupom mantém o código). Sem loja conhecida = preço como antes.
  const loja = lojaDoLink(offer.url || url || "", offer.platform, offer.url);
  const nomeLoja = nomeDaLoja(loja); // caixa alta (Bruno 30/11)
  const naLoja = nomeLoja ? `🛒 ${corDaLoja(loja)} ${nomeLoja}` : "";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const preview: any = {
    url,
    title: ((offer.promo_meta as PromoMeta | null)?.nome_curto || offer.title || "Oferta").slice(0, 120), // 26/11: miniatura com o nome curto
    description: (offer.promo_meta as { aviso?: { descricao?: string } } | null)?.aviso
      ? ((offer.promo_meta as { aviso: { descricao?: string } }).aviso.descricao || "")
      : naLoja && offer.kind !== "cupom" ? naLoja
      : (naLoja ? naLoja + " · " : "") + (offer.kind === "cupom"
      ? `🎟️${(offer.coupon_meta?.codes?.length ? offer.coupon_meta.codes : [offer.coupon_code]).filter(Boolean).join(" · ")}`
      // 30/11 (Bruno): miniatura só com o preço atual, sem o "de R$ X" (o preço original às vezes vem errado)
      : offer.price_current != null ? `💰 ${moneyBRL(offer.price_current)}` : priceLine(offer)),
  };
  // 23/12: a WAHA recusa o card se o link do preview não está no texto; nesse caso usa o 1º link que está no texto
  if (url && !text.includes(url)) preview.url = text.match(/https?:\/\/\S+/)?.[0] ?? url;
  // nunca a imagem de post do Telegram (telesco.pe) — vem com a marca do canal de origem (10/Out)
  if (offer.image_url && !/telesco.pe|telegram.org/i.test(offer.image_url)) preview.image = { url: offer.image_url };

  // 09/Nov: canal (@newsletter) sai como IMAGEM com legenda (foto grande, Bruno pediu); o card de link no canal
  // só mostra miniatura pequena. Sem foto ou se a imagem falhar, cai no card de sempre.
  if (chatId.endsWith("@newsletter") && preview.image?.url) {
    const img: string = preview.image.url;
    const mimetype = /\.png(\?|$)/i.test(img) ? "image/png" : "image/jpeg";
    const r = await fetch(`${perfil.waha_url}/api/sendImage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": WAHA_KEY },
      body: JSON.stringify({ session: perfil.waha_session, chatId, caption: text, file: { mimetype, url: img, filename: mimetype === "image/png" ? "oferta.png" : "oferta.jpg" } }),
      signal: AbortSignal.timeout(60_000),
    }).catch(() => null);
    if (r?.ok) return;
  }

  const res = await fetch(`${perfil.waha_url}/api/send/link-custom-preview`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Api-Key": WAHA_KEY },
    body: JSON.stringify({
      session: perfil.waha_session,
      chatId,
      text,
      // 09/Nov: canal (@newsletter) não mostra a foto "alta qualidade" (vai como arquivo à parte, thumbnailDirectPath);
      // sem HQ a WAHA embute a miniatura na mensagem (jpegThumbnail) e o canal mostra. Grupos seguem em HQ.
      linkPreviewHighQuality: !chatId.endsWith("@newsletter"),
      preview,
    }),
  });
  if (!res.ok) {
    const erro = `WAHA ${res.status}: ${await res.text().catch(() => "")}`;
    // 03/12: foto apagada na loja (404) fazia a WAHA recusar o card e a oferta travava a fila (Lar, 111 tentativas).
    // Falhou com foto → tenta uma vez sem a foto (card só com título/loja).
    if (!preview.image) throw new Error(erro);
    delete preview.image;
    const semFoto = await fetch(`${perfil.waha_url}/api/send/link-custom-preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": WAHA_KEY },
      body: JSON.stringify({ session: perfil.waha_session, chatId, text, linkPreviewHighQuality: false, preview }),
    });
    if (!semFoto.ok) throw new Error(`${erro} | sem foto: WAHA ${semFoto.status}: ${await semFoto.text().catch(() => "")}`);
  }
}

/** Legenda do WhatsApp (*negrito* _itálico_ ~riscado~) → HTML do Telegram. */
function waParaTelegramHtml(text: string): string {
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // só marca colada em espaço/pontuação — não mexe em "_" ou "*" dentro de link
  return esc
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,!?:;])/gm, "$1<b>$2</b>")
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?:;])/gm, "$1<i>$2</i>")
    .replace(/(^|[\s(])~([^~\n]+)~(?=$|[\s).,!?:;])/gm, "$1<s>$2</s>");
}

/** Falha antes de a conexão abrir: a mensagem com certeza não saiu, então repetir não duplica post. */
const TG_SEM_CONEXAO = new Set(["UND_ERR_CONNECT_TIMEOUT", "ETIMEDOUT", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "ENOTFOUND", "EAI_AGAIN"]);

/** 28/12: "fetch failed" perdia o post no canal. Tenta até 3x só quando nem conectou; o motivo vai pro publication_log. */
async function fetchTelegram(url: string, init: RequestInit): Promise<Response> {
  for (let n = 1; ; n++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      const causa = (e as { cause?: { code?: string; errors?: { code?: string }[] } })?.cause;
      const codigo = causa?.code ?? causa?.errors?.[0]?.code ?? "";
      if (n >= 3 || !TG_SEM_CONEXAO.has(codigo)) throw new Error(`Telegram sem conexão (${codigo || "sem código"}, tentativa ${n})`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function sendTelegram(chatId: string, text: string, offer: Offer) {
  if (!TG_TOKEN) throw new Error("TELEGRAM_BOT_OFERTAS não configurado");
  // "> " no começo da linha é citação no WhatsApp, no Telegram aparece cru → tira; rodapé pra quem recebe encaminhado entrar
  const canal = chatId.startsWith("@") ? `\n\n📲 Entre no canal: t.me/${chatId.slice(1)}` : "";
  const html = waParaTelegramHtml(text.replace(/^>\s?/gm, "").trimEnd() + canal);
  const foto = offer.image_url && !/telesco.pe|telegram.org/i.test(offer.image_url) ? offer.image_url : null;
  // foto com legenda (limite 1024); sem foto ou legenda longa → mensagem com prévia do link
  const [metodo, body] = foto && html.length <= 1024
    ? ["sendPhoto", { chat_id: chatId, photo: foto, caption: html, parse_mode: "HTML" }]
    : ["sendMessage", { chat_id: chatId, text: html, parse_mode: "HTML", link_preview_options: { is_disabled: false } }];
  const api = `https://api.telegram.org/bot${TG_TOKEN}/${metodo}`;
  let res = await fetchTelegram(api, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let j = await res.json().catch(() => null);
  // 28/12: às vezes o Telegram não consegue baixar a foto da loja pelo endereço (recusa, nada saiu): mandamos o arquivo
  if (!j?.ok && metodo === "sendPhoto" && foto && /failed to get HTTP URL content|wrong file identifier|wrong type of the web page content/i.test(j?.description ?? "")) {
    const img = await fetch(foto, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10000) });
    if (img.ok && /^image\//.test(img.headers.get("content-type") ?? "")) {
      const fd = new FormData();
      fd.append("chat_id", chatId);
      fd.append("caption", html);
      fd.append("parse_mode", "HTML");
      fd.append("photo", await img.blob(), "foto.jpg");
      res = await fetchTelegram(api, { method: "POST", body: fd });
      j = await res.json().catch(() => null);
    }
  }
  if (!j?.ok) throw new Error(`Telegram ${res.status}: ${j?.description ?? ""}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Resolve config WAHA do perfil da campanha (null = campanha via Evolution)
// ─────────────────────────────────────────────────────────────────────────────

async function resolvePerfilWaha(db: DB, perfilId: string | null | undefined): Promise<PerfilWaha | null> {
  if (!perfilId) return null;
  const { data } = await db
    .from("perfis")
    .select("waha_url, waha_session, waha_urls")
    .eq("id", perfilId)
    .maybeSingle();
  if (data?.waha_url && data?.waha_session) {
    return {
      waha_url: data.waha_url as string,
      waha_session: data.waha_session as string,
      waha_urls: ((data.waha_urls as string[] | null) ?? []).filter(Boolean),
    };
  }
  return null;
}

const wahaTag = (url: string) => `waha:${new URL(url).host.split(".")[0]}`;

/**
 * Revezamento por post: escolhe o servidor seguinte ao que fez o último envio com sucesso da campanha
 * (phone_used = "waha:<host>"). Pula servidor cuja sessão não está WORKING; se nenhum estiver, fica com o principal.
 */
async function pickWaha(db: DB, perfil: PerfilWaha, campaignId: string): Promise<PerfilWaha> {
  const urls = [perfil.waha_url, ...perfil.waha_urls.filter((u) => u !== perfil.waha_url)];
  if (urls.length === 1) return perfil;
  const { data } = await db
    .from("publication_log")
    .select("phone_used")
    .eq("campaign_id", campaignId)
    .eq("status", "success")
    .like("phone_used", "waha:%")
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const last = urls.findIndex((u) => wahaTag(u) === data?.phone_used);
  for (let k = 1; k <= urls.length; k++) {
    const url = urls[(last + k + urls.length) % urls.length];
    try {
      const r = await fetch(`${url}/api/sessions/${perfil.waha_session}`, {
        headers: { "X-Api-Key": WAHA_KEY ?? "" },
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok && (await r.json())?.status === "WORKING") return { ...perfil, waha_url: url };
    } catch {
      /* servidor fora: tenta o próximo */
    }
  }
  return perfil;
}

/** 18/Nov (/chips): servidores cujo número já mandou o teto do dia (celnuvem_aparelhos.teto_dia, dia em BRT). Erro = conjunto vazio. */
async function numerosAcimaDoTeto(db: DB, saudaveis: Map<string, string>): Promise<Set<string>> {
  const fora = new Set<string>();
  try {
    const nums = [...new Set(saudaveis.values())].filter(Boolean);
    if (!nums.length) return fora;
    const { data: aps } = await db.from("celnuvem_aparelhos").select("numero, teto_dia").in("numero", nums);
    const teto = new Map(((aps ?? []) as { numero: string; teto_dia: number | null }[])
      .filter((a) => a.teto_dia != null).map((a) => [a.numero, a.teto_dia as number]));
    if (!teto.size) return fora;
    const brt = new Date(Date.now() - 3 * 3600e3); brt.setUTCHours(0, 0, 0, 0);
    const desde = new Date(brt.getTime() + 3 * 3600e3).toISOString();
    await Promise.all([...saudaveis.entries()].map(async ([url, num]) => {
      const t = teto.get(num);
      if (t == null) return;
      const { count } = await db.from("publication_log").select("id", { count: "exact", head: true })
        .eq("phone_used", wahaTag(url)).eq("status", "success").gte("sent_at", desde);
      if ((count ?? 0) >= t) fora.add(url);
    }));
  } catch {
    /* sem teto se der erro: não trava o disparo */
  }
  return fora;
}

/** Servidores WAHA do perfil com sessão WORKING agora → número conectado (url → "5541..."). */
// 25/Nov: `extras` = número fixo de grupo/canal fora do perfil (ex.: canal Achados da Day, onde só o 4952 é admin).
async function wahaSaudaveis(perfil: PerfilWaha, extras: string[] = []): Promise<Map<string, string>> {
  const urls = [...new Set([perfil.waha_url, ...perfil.waha_urls, ...extras].filter(Boolean))];
  const out = new Map<string, string>();
  await Promise.all(urls.map(async (url) => {
    try {
      const r = await fetch(`${url}/api/sessions/${perfil.waha_session}`, {
        headers: { "X-Api-Key": WAHA_KEY ?? "" },
        signal: AbortSignal.timeout(5000),
      });
      const s = r.ok ? await r.json() : null;
      if (s?.status === "WORKING") out.set(url, String(s.me?.id ?? "").split("@")[0]);
    } catch {
      /* fora do ar */
    }
  }));
  // mantém a ordem do perfil (principal primeiro)
  return new Map(urls.filter((u) => out.has(u)).map((u) => [u, out.get(u)!]));
}

/**
 * Avisa o Bruno no WhatsApp quando um número levou "rate-overlimit" neste post.
 * Só avisa (não pausa). No máximo 1 aviso por número por hora: se já houve rate-overlimit
 * desse número na hora anterior ao post, não repete.
 */
async function avisarRateLimit(
  db: DB, perfil: PerfilWaha, saudaveis: Map<string, string>, limitados: Map<string, number>,
  campaignId: string, inicioPost: string,
) {
  const desde = new Date(Date.parse(inicioPost) - 60 * 60_000).toISOString();
  const linhas: string[] = [];
  for (const [url, n] of limitados) {
    const { count } = await db
      .from("publication_log")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", campaignId)
      .eq("phone_used", wahaTag(url))
      .eq("status", "error")
      .ilike("error_message", "%rate-overlimit%")
      .gte("sent_at", desde)
      .lt("sent_at", inicioPost);
    if ((count ?? 0) > 0) continue;
    const num = saudaveis.get(url) || wahaTag(url);
    linhas.push(`• número final ${num.slice(-4)} (${wahaTag(url).replace("waha:", "")}): ${n} grupo(s) recusados`);
  }
  if (!linhas.length) return;
  const via = [...saudaveis.keys()].find((u) => !limitados.has(u)) ?? [...saudaveis.keys()][0];
  if (!via) return;
  const hora = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  const text = `⚠️ *Ofertas Maternas: rate-overlimit* (${hora})\n\nO WhatsApp limitou envio em:\n${linhas.join("\n")}\n\nOs disparos seguem normais (sem pausa automática). Se repetir, vale diminuir o ritmo desse número.`;
  try {
    await fetch(`${via}/api/sendText`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": WAHA_KEY },
      body: JSON.stringify({ session: perfil.waha_session, chatId: ALERTA_CHAT, text }),
    });
  } catch {
    /* aviso é best-effort */
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Timer / seleção de fila
// ─────────────────────────────────────────────────────────────────────────────

async function campaignIsDue(db: DB, campaign: Campaign): Promise<boolean> {
  const { data } = await db
    .from("publication_log")
    .select("sent_at")
    .eq("campaign_id", campaign.id)
    .eq("status", "success")
    .order("sent_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data?.sent_at) return true;
  const elapsedMin = (Date.now() - new Date(data.sent_at as string).getTime()) / 60_000;
  // 21/12 rotina do dia (lib/rotina.ts): a geral das Maternas solta o que a hora pede, espalhado por igual na hora
  // (ex.: 6 na hora = 1 a cada 10 min), com no mínimo 2 min entre um envio e outro
  if (usaRotina(campaign)) {
    if (elapsedMin < 2) return false;
    // 21/12 revisão: contava no publication_log (1 linha por grupo, ~198 por post) com limit 500 = travava em 3 posts
    const { count } = await db.from("publication_queue").select("id", { count: "exact", head: true })
      .contains("campaign_ids", [campaign.id]).eq("status", "published").gte("published_at", inicioDaHora());
    const saiu = count ?? 0;
    return saiu < devidoAteAgora();
  }
  // 22/Out: a operação manual concentrava posts das 8h às 11h (cupons especiais de manhã) →
  // na campanha geral, de manhã o intervalo cai pra 2 min (o resto do dia segue o da campanha)
  // fim de semana (31/Out): a geral espalha no máx. 30 posts pela janela, sem o ritmo de 2 min da manhã
  const fds = intervaloFimDeSemana(campaign);
  if (fds != null) return elapsedMin >= Math.max(campaign.timer_minutes, fds);
  const hBrt = new Date(Date.now() - 3 * 3600_000).getUTCHours();
  // 04/Nov: só campanha de ritmo rápido (Maternas, 5 min) acelera de manhã; a do geek (30 min) segue o próprio intervalo
  // 11/11: ritmo constante de 7 min na geral das 6h à meia-noite (teto 140 = o dobro; sem o acelerado da manhã,
  // que gastaria a cota antes do almoço)
  // 27/11 (Bruno: "pode ligar 170"): plantão espera 2 min depois de cada envio (~1 post a cada 7 min); 11/11 eram 3
  if (ehDiaFritar() && (campaign.categoria ?? "geral") === "geral" && campaign.timer_minutes <= 5) return elapsedMin >= (ehDia1111() ? 3 : 2); // só a das Maternas; conta do fim do envio (~5 min) → 1 post a cada ~8 min (Bruno 11/11: "dia de fritar")
  const manha = (campaign.categoria ?? "geral") === "geral" && campaign.timer_minutes <= 5 && hBrt >= 8 && hBrt < 11;
  return elapsedMin >= (manha ? Math.min(campaign.timer_minutes, 2) : campaign.timer_minutes);
}

/** 10/Dez (Bruno: "como é enviado posts depois do horário já definido?"): a janela só era vista ao ENTRAR na fila.
 *  Agora vale também na hora de enviar. O Brunotropolis (geek) fica como estava. */
function foraDaJanela(campaign: Campaign): { ini: number; fim: number } | null {
  if (!campaign.perfil_id || campaign.perfil_id === PERFIL_GEEK || campaign.auto_window_end == null) return null;
  if (ehDiaFritar()) return null; // dia de fritar (11/11) tem janela própria no auto-enqueue
  const c = comPlantao(campaign);
  // 21/12 rotina do dia: a geral das Maternas usa a janela da grade (até 20h59)
  const jr = usaRotina(campaign) ? janelaRotina() : null;
  const ini = jr?.ini ?? c.auto_window_start ?? 8, fim = jr?.fim ?? c.auto_window_end ?? 24;
  const h = new Date(Date.now() - 3 * 3600_000).getUTCHours();
  return h < ini || h >= fim || emPausaPlantao(h, c.perfil_id) ? { ini, fim } : null;
}
/** fora da janela só sai o que uma pessoa mandou postar: sem hora marcada, ou marcado de propósito pra fora dela.
 *  Automático e agendado que atrasou esperam a manhã. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function podeForaDaJanela(q: any, j: { ini: number; fim: number }): boolean {
  if (!q?.created_by) return false;
  if (!q.scheduled_at) return true;
  const h = new Date(Date.parse(q.scheduled_at) - 3 * 3600_000).getUTCHours();
  return h < j.ini || h >= j.fim;
}

async function pickNextForCampaign(db: DB, campaignId: string, fora: { ini: number; fim: number } | null = null): Promise<QueueItem | null> {
  const nowIso = new Date().toISOString();
  const { data: items } = await db
    .from("publication_queue")
    .select("id, offer_id, campaign_ids, scheduled_at, status, created_by, offer:offers(kind, promo_meta)")
    .in("status", ["pending"])
    .contains("campaign_ids", [campaignId])
    .or(`scheduled_at.is.null,scheduled_at.lte.${nowIso}`)
    .order("position", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(20);
  if (!items?.length) return null;
  // 11/Nov: item com horário marcado que já venceu sai primeiro (cupom fresco e exclusiva furam a fila com
  // posição menor e deixavam os agendados parados; cada post leva ~12 min pros 172 grupos)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let ordem = [...(items as any[])].sort((a, b) => (a.scheduled_at ? 0 : 1) - (b.scheduled_at ? 0 : 1));
  // 11/Nov (Bruno: "é para mesclar com os nossos produtos padrões"): agendado, cupom e exclusiva não saem dois
  // seguidos — se o último post foi um deles e tem produto comum na fila, sai o produto comum primeiro.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const especial = (q: any) => !!q?.scheduled_at || q?.offer?.kind === "cupom" || !!q?.offer?.promo_meta?.exclusiva;
  const { data: ultimo } = await db.from("publication_queue").select("scheduled_at, offer:offers(kind, promo_meta)")
    .eq("status", "published").contains("campaign_ids", [campaignId])
    .order("published_at", { ascending: false }).limit(1).maybeSingle();
  if (especial(ultimo) && ordem.some((q) => !especial(q))) ordem = [...ordem.filter((q) => !especial(q)), ...ordem.filter(especial)];
  if (fora) {
    // cupom automático que não saiu no horário não serve mais de manhã: sai da fila (só o que é dessa campanha sozinha)
    const velhos = ordem.filter((q) => !q.created_by && !q.scheduled_at && q.offer?.kind === "cupom" && q.campaign_ids?.length === 1).map((q) => q.id);
    if (velhos.length) await db.from("publication_queue").update({ status: "error", error_message: "cupom não saiu dentro do horário" }).in("id", velhos).eq("status", "pending");
    ordem = ordem.filter((q) => podeForaDaJanela(q, fora));
  }
  for (const item of ordem) {
    const { count } = await db
      .from("publication_log")
      .select("id", { count: "exact", head: true })
      .eq("queue_id", item.id)
      .eq("campaign_id", campaignId)
      .eq("status", "success");
    if ((count ?? 0) === 0) return item as QueueItem;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Publica UM queue item pra UMA campanha (todos os grupos habilitados)
// ─────────────────────────────────────────────────────────────────────────────

export async function publishQueueItemForCampaign(
  db: DB,
  queueItem: QueueItem,
  campaign: Campaign,
  retomar = false // 29/12: post cortado no meio, manda só pros grupos que não receberam
): Promise<{ successes: number; failures: number }> {
  const perfilBase = await resolvePerfilWaha(db, campaign.perfil_id);
  const perfilWaha = perfilBase ? await pickWaha(db, perfilBase, campaign.id) : null;
  const viaWaha = !!perfilWaha;
  // servidores WAHA saudáveis agora (url → número) — cada grupo sai pelo seu número fixo
  const [{ data: offer }, { data: phones }, { data: groups }] = await Promise.all([
    db.from("offers").select("*").eq("id", queueItem.offer_id).maybeSingle(),
    db.from("campaign_phones").select("id, phone_number, evolution_instance_id")
      .eq("campaign_id", campaign.id).eq("is_active", true).eq("is_admin", false),
    db.from("campaign_groups").select("id, group_jid, group_name, waha_url")
      .eq("campaign_id", campaign.id).eq("is_enabled", true),
  ]);

  if (!offer) throw new Error("offer não encontrado");
  const phoneList = (phones ?? []) as Phone[];
  let groupList = (groups ?? []) as Group[];
  if (groupList.length === 0) throw new Error("nenhum grupo habilitado na campanha");
  if (retomar) {
    const ja = await gruposQueReceberam(db, queueItem.id, campaign.id);
    groupList = groupList.filter((g) => !ja.has(g.group_jid));
    if (!groupList.length) { await maybeMarkQueueDone(db, queueItem); return { successes: 0, failures: 0 }; }
  }
  const saudaveis = perfilBase
    ? await wahaSaudaveis(perfilBase, groupList.map((g) => g.waha_url).filter((u): u is string => !!u))
    : new Map<string, string>();
  if (!viaWaha && phoneList.length === 0) {
    throw new Error("nenhum telefone ativo (não-admin) na campanha");
  }

  // cupom geral do dia (capturado do Telegram) que vale pro preço — só produto sem cupom próprio
  const o = offer as Offer;
  // 09/Nov: AVISO agendado (arte + texto pronto + link, ex.: aquecimento do 11/11, convite pros grupos).
  // promo_meta.aviso = { descricao }. Sai com o texto do jeito que foi escrito (extra_text), sem IA, sem cupom do dia,
  // sem trocar o link. Card do WhatsApp usa a arte (image_url) e o link (affiliate_url).
  const aviso = (o.promo_meta as { aviso?: { descricao?: string } } | null)?.aviso ?? null;
  // 26/Nov (Bruno): última barreira, vale até pro post manual: lista de bloqueio do painel e venda internacional
  if (!aviso && o.kind !== "cupom") {
    const m = motivoBloqueio(await carregarBloqueios(db), (o as { perfil_id?: string | null }).perfil_id ?? campaign.perfil_id, o as unknown as Parameters<typeof motivoBloqueio>[2]);
    if (m) throw new Error(`bloqueado: ${m}`);
  }
  // 18/Nov: confere o preço na loja antes de postar (Amazon desde 23/12, além do Amazon Refresh)
  const conf = await conferirPrecoAntesDePostar(db, o as unknown as Parameters<typeof conferirPrecoAntesDePostar>[1]);
  if (!conf.ok) throw new Error(`preço não confere: ${conf.motivo}`);
  if (conf.mudou) console.log("[conferir-preco]", o.id, conf.motivo);
  // 18/Nov: filtro do Google (preço de mercado): tira "De" inflado; só barra preço muito acima do mercado
  if (!aviso) {
    const g = await filtroGoogle(db, o as unknown as Parameters<typeof filtroGoogle>[1]);
    if (!g.ok) throw new Error(`fora do mercado: ${g.motivo}`);
    if (g.acao === "tirou_de") console.log("[filtro-google]", o.id, g.motivo);
  }
  // 21/12 (Bruno: "se o cupom estiver vencido não sai o produto, pq ele só teria apelo se tivesse com o cupom"):
  // produto que veio com cupom próprio. Não dá pra testar o cupom na loja, então vale a idade do código: do canal do
  // Telegram até 6h, dos coletores até 24h; código esgotado conhecido (CODIGO_MORTO) nunca. Vencido = o produto não
  // sai. Campeão (já vendeu sem depender do cupom) sai sem o código.
  // 21/12 noite: oferta montada do Promoçãozinha que não saiu em 40 min não sai mais (condição/estoque some)
  const cupMg = (o.promo_meta as { cupom_magalu?: { em?: string } } | null)?.cupom_magalu;
  if (!aviso && cupMg?.em && Date.now() - new Date(cupMg.em).getTime() > 8 * 3600_000) throw new Error("cupom vencido: cupom da Magalu com mais de 8h");
  const montada = (o.promo_meta as { montada?: { em?: string } } | null)?.montada;
  if (!aviso && montada?.em && Date.now() - new Date(montada.em).getTime() > 40 * 60_000) throw new Error("oferta montada vencida (mais de 40 min)");
  if (!aviso && o.kind !== "cupom" && (o.coupon_code || o.coupon_meta?.codes?.length) && lojaDoLink(o.affiliate_url || o.url || "", o.platform) !== "natura") {
    const oo = o as unknown as { created_at?: string; source?: string | null; campeao?: boolean | null };
    const idadeH = (Date.now() - new Date(oo.created_at ?? 0).getTime()) / 3600_000;
    const limiteH = oo.source === "telegram" ? 6 : 24;
    const codigos = [o.coupon_code, ...(o.coupon_meta?.codes ?? [])].filter(Boolean).map((x) => String(x).toUpperCase());
    const morto = codigos.some((x) => CODIGO_MORTO.has(x));
    if (morto || idadeH > limiteH) {
      if (!oo.campeao) throw new Error(`cupom vencido: ${morto ? "código esgotado" : `código de ${Math.round(idadeH)}h (limite ${limiteH}h)`}`);
      o.coupon_code = null;
      if (o.coupon_meta) o.coupon_meta = { ...o.coupon_meta, codes: [] };
    }
  }
  // 24/12: anúncio do ML com cupom próprio (lido agora na página) leva esse, e não um código geral que ninguém testou
  if (!aviso && viaWaha && o.kind !== "cupom" && !o.promo_meta?.cupom_anuncio && !o.promo_meta?.leve && !o.coupon_code && !o.coupon_meta?.codes?.length) {
    const c = melhorCupom(await loadCuponsDoDia(db), o.platform, o.price_current, o.promo_meta);
    if (c) o.cupom_dia = { code: c.code, regra: c.regra };
  }
  // 16/12 (Garimpeira): Natura sai com o cupom da consultoria, como a equipe (82% dos posts)
  // 17/12: oferta Avon/Natura do coletor chega com platform null: a loja vem do link.
  // 21/12 noite (Bruno: "cupom da natura... não criar cupons falsos ou que não funcionam"): o código que vem dentro do
  // post de produto dos canais é da consultora DELES (@amigacompra: PRIMEIRAML, BLACK, AMIGA, na loja amigacompraoficial)
  // e não vale na loja da Day. Natura sai SÓ com o cupom do mês da Natura (DEZEMBRO, JUNHO, NATURAOFF: o mesmo em
  // qualquer consultora, era o que a equipe usava), lido dos anúncios de cupom, dentro da validade, e com o preço já
  // com o cupom quando o anúncio diz o % (os canais mostram assim).
  if (!aviso && lojaDoLink(o.affiliate_url || o.url || "", o.platform) === "natura" && o.kind !== "cupom") {
    o.coupon_code = null;
    if (o.coupon_meta) o.coupon_meta = { ...o.coupon_meta, codes: [] };
    const cn = await cupomNaturaInfo(db);
    if (cn) o.cupom_dia = { code: cn.code, regra: "", pct: cn.pct };
  }
  // 04/Nov: post sai com o link DIRETO da loja (como no manual), não mais com o link curto que contava clique
  // por grupo. Desfazer = trocar linkDaLoja por garantirLinkCurto(db, o.id, linkBase, dominio, o.platform, o.kind).
  let linkBase = o.affiliate_url || o.url;
  const linkOriginal = linkBase;
  let lnksBase: string | null = null; // 30/11: link lnks.app.br da metade de teste (null = todos com o direto)
  let codLnks = "m";
  let lnksTodos = false; // 30/11: campanha fora do teste das metades = todos os grupos com lnks
  if (viaWaha && campaign.perfil_id && !aviso) {
    const { data: pf } = await db.from("perfis").select("short_domain, slug").eq("id", campaign.perfil_id).maybeSingle();
    // 04/Nov: perfil que não é o Maternas (BRUNOTROPOLIS/geek) usa marca "g": Amazon com a tag própria
    // buscadorgeek-20 (desde 16/Nov; antes era a manualdorec0c-20), Shopee com sub_id 0-g, ML etiqueta buscadorgeek — não mistura com as campanhas do Maternas.
    // 25/Nov: Lar e Mãe (e os canais Manual RN / Achados / Adultos) são da conta do Manual, não do Geek.
    const cod = pf?.slug && !["ofertas-maternas", "ofertas-lar", "ofertas-mae"].includes(pf.slug as string) ? "g" : codigoCampanha(pf?.slug as string | undefined, campaign.categoria);
    linkBase = await linkDaLoja(linkBase, (pf?.short_domain as string | null) ?? null, o.platform, cod);
    o.affiliate_url = linkBase;
    codLnks = cod;
    // 16/12 (Bruno): link conferido até o fim antes de postar (conferir-link.ts). Errado = barra com o motivo.
    if (CONFERIR_LINK_LIGADO && o.kind !== "cupom") {
      const cl = await conferirLink(linkBase, lojaDoLink(linkBase, o.platform), o.title);
      if (!cl.ok) throw new Error(`link não confere: ${cl.motivo}`);
    }
    // 30/11: teste lnks.app.br — só em campanha com 2+ grupos de WhatsApp (metade recebe lnks, metade o direto)
    const nWa = groupList.filter((g) => !g.group_jid.startsWith("tg:")).length;
    // 30/11 (Bruno: "quero nos de beleza, fraldas, enxoval, brunotropolis, cupons e lar também"): as outras campanhas
    // (cod f/c/e/l/b/g) recebem lnks em TODOS os grupos, cupom incluso. O teste das metades segue só nas Maternas (m).
    // Canais (categoria "canal") ficam de fora. Desfazer = voltar a condição pra só "nWa >= 2 && o.kind !== cupom".
    lnksTodos = cod !== "m";
    // 05/Dez (Tio Patinhas, Bruno: "ajusta os dois"): Amazon fora do lnks, sai sempre com o link direto. De 01 a 03/12 a
    // metade lnks deu 233 cliques e 0 venda na Amazon (direta: 37 vendas); conversão da conta caiu de 18% pra 4-7%.
    // Desfazer = tirar o "&& lojaDoLink(...) !== amazon".
    // 14/Dez (Bruno: "retomar os links das plataformas, a url encurtada, e aposentar nossos links personalizados"):
    // lnks DESLIGADO em todas as campanhas. 30/11-13/12 a metade lnks converteu metade da direta no ML (7% x 12%,
    // R$ 191 x R$ 468 na semana 07-13/12). Post sai com o link curto da loja (meli.la, s.shopee, amzn.to).
    // Desfazer = LNKS_LIGADO = true.
    const LNKS_LIGADO = false;
    const usaLnks = LNKS_LIGADO && campaign.categoria !== "canal" && lojaDoLink(linkBase, o.platform) !== "amazon" && (lnksTodos ? nWa >= 1 : nWa >= 2 && o.kind !== "cupom");
    if (usaLnks) {
      try {
        // ML da metade lnks sai com a etiqueta própria (mrnoflnks) pra separar a venda das duas metades
        const codEt = LNKS_ETIQUETA[cod];
        const baseLnks = codEt && lojaDoLink(linkBase, o.platform) === "ml"
          ? await linkDaLoja(linkOriginal, (pf?.short_domain as string | null) ?? null, o.platform, codEt) : linkBase;
        lnksBase = await linkLnks(db, o.id, baseLnks, o.platform, cod, codEt, o.url);
      } catch (e) { console.warn("[lnks]", e instanceof Error ? e.message : e); }
    }
    // 26/11: a vitrine pública (promoções do dia, função vitrine_maternas) mostra o link igual saiu no grupo,
    // com a etiqueta da campanha. Guarda por campanha; falhar aqui nunca segura o post.
    try {
      const { data: qrow } = await db.from("publication_queue").select("links_postados").eq("id", queueItem.id).maybeSingle();
      const atuais = ((qrow as { links_postados?: Record<string, string> } | null)?.links_postados) ?? {};
      await db.from("publication_queue").update({ links_postados: { ...atuais, [campaign.id]: linkBase } }).eq("id", queueItem.id);
    } catch (e) { console.warn("[links_postados]", e instanceof Error ? e.message : e); }
  }
  if (viaWaha && !aviso && o.kind !== "cupom") await garantirNomeCurto(db, o);
  let caption = aviso ? (o.extra_text || "").trim() : await buildCaption(o, campaign, viaWaha ? "maternity" : "geek");
  // 26/11: a WAHA recusa o card quando o texto não tem o link do preview ("text must include the URL") e o aviso
  // ficava tentando de novo e travando a fila. Aviso sem o link no texto ganha o link no fim.
  const urlCard = o.affiliate_url || o.url;
  if (aviso && caption && urlCard && !caption.includes(urlCard)) caption = `${caption}\n\n👉 ${urlCard}`;
  if (aviso && !caption) throw new Error("aviso sem texto (extra_text)");
  let successes = 0;
  let failures = 0;

  // WAHA: cada grupo sai pelo seu número fixo (campaign_groups.waha_url); se o número dele estiver fora,
  // vai pelo próximo saudável. A ordem intercala os números pra cada um respirar entre os próprios envios.
  // 18/Nov (/chips): TETO DIÁRIO por número (celnuvem_aparelhos.teto_dia). Número que já mandou o teto hoje
  // não recebe grupo: o grupo dele vai pra outro saudável abaixo do teto. Se todos estourarem ou der erro, segue como antes.
  const acimaDoTeto = await numerosAcimaDoTeto(db, saudaveis);
  const vivosTodos = [...saudaveis.keys()];
  const vivos = vivosTodos.filter((u) => !acimaDoTeto.has(u)).length ? vivosTodos.filter((u) => !acimaDoTeto.has(u)) : vivosTodos;
  const servidorDe = (g: Group, i: number) =>
    g.waha_url && saudaveis.has(g.waha_url) && (!acimaDoTeto.has(g.waha_url) || vivos.length === vivosTodos.length)
      ? g.waha_url : vivos.length ? vivos[i % vivos.length] : perfilWaha?.waha_url ?? "";
  // cada número com a sua fila de grupos
  const ehTelegram = (g: Group) => g.group_jid.startsWith("tg:");
  const tgList = groupList.filter(ehTelegram);
  const waList = groupList.filter((g) => !ehTelegram(g));
  const filas = new Map<string, Group[]>();
  if (viaWaha) {
    waList.forEach((g, i) => {
      const u = servidorDe(g, i);
      if (!filas.has(u)) filas.set(u, []);
      filas.get(u)!.push(g);
    });
  }
  const rateLimitados = new Map<string, number>(); // url → nº de grupos com rate-overlimit neste post
  const inicioPost = new Date().toISOString();
  const espera = (min: number, max: number) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

  const enviar = async (group: Group, url: string) => {
    const phone = phoneList.length ? phoneList[Math.floor(Math.random() * phoneList.length)] : null;
    const usado = ehTelegram(group) ? "telegram" : viaWaha ? wahaTag(url) : phone?.phone_number ?? "";
    try {
      if (ehTelegram(group)) {
        const lk = linkBase.includes("/l/") ? comGrupo(linkBase, "tg", CAMPANHA_CODIGO[campaign.categoria ?? "geral"]) : linkBase;
        await sendTelegram(group.group_jid.slice(3), caption.split(linkBase).join(lk), o);
      } else if (viaWaha) {
        // cada grupo recebe o link com a marca dele (?g=51) — o encurtador conta o clique por grupo
        const lk = lnksBase && (lnksTodos || grupoNoLnks(group.group_name, group.group_jid))
          ? comGrupo(lnksBase, marcaGrupo(group.group_name, group.group_jid), codLnks)
          : linkBase.includes("/l/") ? comGrupo(linkBase, marcaGrupo(group.group_name, group.group_jid), CAMPANHA_CODIGO[campaign.categoria ?? "geral"]) : linkBase;
        await sendCardWaha({ ...perfilWaha!, waha_url: url }, group.group_jid, caption.split(linkBase).join(lk), { ...o, affiliate_url: lk });
      } else {
        await sendTextEvolution(phone!.evolution_instance_id, group.group_jid, caption);
      }
      await db.from("publication_log").insert({
        queue_id: queueItem.id,
        campaign_id: campaign.id,
        group_jid: group.group_jid,
        group_name: group.group_name,
        phone_used: usado,
        status: "success",
      });
      successes++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (viaWaha && /rate-overlimit/i.test(msg)) rateLimitados.set(url, (rateLimitados.get(url) ?? 0) + 1);
      await db.from("publication_log").insert({
        queue_id: queueItem.id,
        campaign_id: campaign.id,
        group_jid: group.group_jid,
        group_name: group.group_name,
        phone_used: usado,
        status: "error",
        error_message: msg,
      });
      failures++;
    }
  };

  // Telegram corre em paralelo com o WhatsApp (não depende dos números)
  const telegram = Promise.all(tgList.map((g) => enviar(g, "")));
  if (viaWaha) {
    // números em paralelo; cada um começa com uma folguinha sorteada pra não sair tudo no mesmo segundo
    await Promise.all([...filas.entries()].map(async ([u, lista]) => {
      await espera(0, 2000);
      for (const g of lista) {
        const antes = rateLimitados.get(u) ?? 0;
        await enviar(g, u);
        if ((rateLimitados.get(u) ?? 0) > antes) await espera(PAUSA_RATE_LIMIT_MS, PAUSA_RATE_LIMIT_MS + 5000);
        else await espera(GAP_NUMERO_MIN_MS, GAP_NUMERO_MAX_MS);
      }
    }));
  } else {
    for (const g of waList) { await enviar(g, ""); await espera(GAP_MIN_MS, GAP_MAX_MS); }
  }
  await telegram;

  if (rateLimitados.size) await avisarRateLimit(db, perfilWaha!, saudaveis, rateLimitados, campaign.id, inicioPost);

  await maybeMarkQueueDone(db, queueItem);
  return { successes, failures };
}

async function maybeMarkQueueDone(db: DB, item: QueueItem) {
  const { data: logs } = await db
    .from("publication_log")
    .select("campaign_id, status")
    .eq("queue_id", item.id);
  const successCampaigns = new Set(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((logs ?? []) as any[])
      .filter((l) => l.status === "success" && l.campaign_id)
      .map((l) => l.campaign_id as string)
  );
  const allDone = item.campaign_ids.every((cid) => successCampaigns.has(cid));
  if (allDone) {
    await db
      .from("publication_queue")
      .update({ status: "published", published_at: item.published_at ?? new Date().toISOString() })
      .eq("id", item.id);
    // só a campanha geral "gasta" a oferta; campanha de categoria (fraldas/cupons/enxoval) posta
    // a mesma oferta sem tirar ela do Ofertas Maternas (19/Out)
    const { data: cats } = await db.from("campaigns").select("categoria").in("id", item.campaign_ids);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const temGeral = !cats?.length || (cats as any[]).some((c) => (c.categoria ?? "geral") === "geral");
    if (temGeral) await db.from("offers").update({ status: "published" }).eq("id", item.offer_id);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// TICK — roda pra todas as campanhas ativas
// ─────────────────────────────────────────────────────────────────────────────

const MAX_RODADAS_SEM_ENVIO = 3;

export interface TickResult {
  campaigns_checked: number;
  campaigns_due: number;
  publications: number;
  errors: string[];
}

/** grupos que já receberam este post nesta campanha */
async function gruposQueReceberam(db: DB, queueId: string, campaignId: string): Promise<Set<string>> {
  const { data, error } = await db.from("publication_log").select("group_jid")
    .eq("queue_id", queueId).eq("campaign_id", campaignId).eq("status", "success").limit(1000);
  if (error) throw new Error(`não deu pra ler quem já recebeu: ${error.message}`); // sem a lista, reenviar duplicaria
  return new Set(((data ?? []) as { group_jid: string }[]).map((x) => x.group_jid));
}

/**
 * Item preso em "publishing" (o processo morreu no meio do envio — ex.: deploy durante o post, 19/Out)
 * trava a fila da campanha pra sempre.
 *   - não chegou em nenhum grupo, 20 min parado → volta pra "pending"
 *   - chegou em algum grupo → 29/12 (Bruno: "pode resolver esses bugs"; a VPS caiu às 19h42 e 131 de 192 grupos ficaram
 *     sem o post): a campanha retoma só com os grupos que faltam (retomarCortado). Era: fechava como "published" e
 *     ninguém ficava sabendo. O que não dá pra retomar (passou de 2h, fora do horário, campanha parada) fecha como
 *     "published" com "parcial: chegou em X grupos" no error_message.
 */
const RETOMAR_ATE_MS = 2 * 3600_000; // depois disso o preço e o cupom já podem ser outros
const PARADO_MS = 5 * 60_000; // sem nenhum envio há 5 min = ninguém está mandando (intervalo normal ~7 s, pausa de limite 30 s)
interface Preso extends QueueItem { created_at: string; ultimo: number | null; ok: number }

async function lerPresos(db: DB): Promise<Preso[]> {
  const { data } = await db.from("publication_queue").select("id, offer_id, campaign_ids, created_at, published_at").eq("status", "publishing").limit(20);
  const out: Preso[] = [];
  for (const q of (data ?? []) as Omit<Preso, "ultimo" | "ok">[]) {
    const { data: ult } = await db.from("publication_log").select("sent_at").eq("queue_id", q.id)
      .order("sent_at", { ascending: false }).limit(1).maybeSingle();
    const { count } = await db.from("publication_log").select("id", { count: "exact", head: true })
      .eq("queue_id", q.id).eq("status", "success");
    out.push({ ...q, ultimo: ult?.sent_at ? Date.parse(ult.sent_at as string) : null, ok: count ?? 0 });
  }
  return out;
}
const daParaRetomar = (q: Preso, c: Campaign | undefined) =>
  !!c && q.ok > 0 && q.campaign_ids.length === 1 && Date.now() - Date.parse(q.published_at ?? q.created_at) < RETOMAR_ATE_MS && !foraDaJanela(c);

async function destravarPresos(db: DB, camps: Campaign[]): Promise<Preso[]> {
  const presos = await lerPresos(db);
  const retomaveis: Preso[] = [];
  for (const q of presos) {
    if (daParaRetomar(q, camps.find((c) => c.id === q.campaign_ids[0]))) { retomaveis.push(q); continue; }
    // com envio: conta desde o último envio. Sem nenhum envio: desde que começou (antes de 29/12 não havia o início:
    // vale a entrada na fila + 70 min)
    const ref = q.ultimo ?? (q.published_at ? Date.parse(q.published_at) : Date.parse(q.created_at) + 70 * 60_000);
    if (Date.now() - ref < 20 * 60_000) continue; // ainda pode estar enviando
    await db.from("publication_queue")
      .update(q.ok ? { status: "published", published_at: q.published_at ?? new Date().toISOString(), error_message: `parcial: envio cortado, chegou em ${q.ok} grupos` } : { status: "pending", published_at: null })
      .eq("id", q.id).eq("status", "publishing");
  }
  return retomaveis;
}

/** Manda o post cortado pros grupos que faltam. true = a campanha trabalhou nele agora. */
async function retomarCortado(db: DB, q: Preso, campaign: Campaign): Promise<boolean> {
  // relê agora: a lista foi montada no começo da rodada e outra rodada pode ter terminado (ou estar mandando) este post
  const agora = (await lerPresos(db)).find((x) => x.id === q.id);
  if (!agora || !daParaRetomar(agora, campaign)) return false;
  if (Date.now() - (agora.ultimo ?? Date.now()) < PARADO_MS) return false; // ainda pode estar enviando (ou a versão antiga, no deploy)
  // servidor recém-ligado: os números de WhatsApp voltam depois do painel. Espera todos, até 15 min.
  const perfil = await resolvePerfilWaha(db, campaign.perfil_id);
  if (perfil) {
    const vivos = (await wahaSaudaveis(perfil)).size, todos = new Set([perfil.waha_url, ...perfil.waha_urls].filter(Boolean)).size;
    if (!vivos || (vivos < todos && process.uptime() < 15 * 60)) return false;
  }
  let motivo = "";
  try {
    await publishQueueItemForCampaign(db, q, campaign, true);
  } catch (e) { motivo = e instanceof Error ? e.message : String(e); } // preço mudou, cupom venceu: fica nos que já receberam
  const { count: total } = await db.from("campaign_groups").select("id", { count: "exact", head: true }).eq("campaign_id", campaign.id).eq("is_enabled", true);
  const recebeu = (await gruposQueReceberam(db, q.id, campaign.id)).size;
  await db.from("publication_queue").update({
    status: "published", published_at: q.published_at ?? new Date().toISOString(),
    error_message: recebeu < (total ?? 0) ? `parcial: envio cortado, chegou em ${recebeu} de ${total} grupos${motivo ? ` (${motivo})` : ""}` : null,
  }).eq("id", q.id);
  console.log("[retomar]", q.id, `${q.ok} > ${recebeu} de ${total}`, motivo);
  return true;
}

/** 23/12: o relógio roda a cada minuto e um post pode levar mais que isso até o 1º envio (confere preço, link,
 *  escreve a legenda). Nesse meio-tempo o campaignIsDue ainda não via nada e a rodada seguinte soltava outro post
 *  junto (10 pares em 178 posts desde 21/12). Agora cada campanha só trabalha um post por vez.
 *  Fica na memória de propósito: se o processo cai no meio (deploy), a trava some junto e a fila não para. */
const emEnvio = new Map<string, number>();
const TRAVA_MAX_MS = 20 * 60_000; // envio pendurado não segura a campanha pra sempre

export async function tickAll(db: DB): Promise<TickResult> {
  const result: TickResult = { campaigns_checked: 0, campaigns_due: 0, publications: 0, errors: [] };

  const { data: campaigns } = await db
    .from("campaigns")
    .select("id, name, timer_minutes, ai_prompt, perfil_id, categoria, auto_window_start, auto_window_end")
    .eq("is_active", true);

  const camps = (campaigns ?? []) as Campaign[];
  result.campaigns_checked = camps.length;

  const cortados = await destravarPresos(db, camps);

  for (const campaign of camps) {
    if (Date.now() - (emEnvio.get(campaign.id) ?? 0) < TRAVA_MAX_MS) continue; // outra rodada está com ela
    const minha = Date.now();
    emEnvio.set(campaign.id, minha);
    try {
      if (ehDia1111() && campaign.perfil_id === PERFIL_GEEK) continue; // 11/11: nada no Brunotropolis (Bruno, 10/Nov)
      const fora = foraDaJanela(campaign);
      const cortado = cortados.find((q) => q.campaign_ids[0] === campaign.id);
      if (cortado && (await retomarCortado(db, cortado, campaign))) { result.publications++; continue; }
      if (!(await campaignIsDue(db, campaign))) continue;
      result.campaigns_due++;

      const item = await pickNextForCampaign(db, campaign.id, fora);
      if (!item) continue;

      item.published_at = new Date().toISOString(); // início do envio: é a hora em que o post conta na grade
      await db.from("publication_queue").update({ status: "publishing", published_at: item.published_at }).eq("id", item.id);

      try {
        const { successes, failures } = await publishQueueItemForCampaign(db, item, campaign);
        if (successes > 0) result.publications++;
        const { data: fresh } = await db
          .from("publication_queue")
          .select("status")
          .eq("id", item.id)
          .maybeSingle();
        if (fresh && (fresh as { status: string }).status === "publishing") {
          // 03/12: oferta que não chega em nenhum grupo voltava pra fila e era tentada de novo a cada minuto,
          // pra sempre, travando a campanha. Depois de 3 rodadas sem nenhum envio, sai da fila como erro.
          let desiste = false;
          if (successes === 0 && failures > 0) {
            const { count: erros } = await db.from("publication_log").select("id", { count: "exact", head: true })
              .eq("queue_id", item.id).eq("campaign_id", campaign.id).eq("status", "error");
            desiste = (erros ?? 0) >= failures * MAX_RODADAS_SEM_ENVIO;
          }
          await db.from("publication_queue").update(desiste
            ? { status: "error", published_at: null, error_message: `não chegou em nenhum grupo em ${MAX_RODADAS_SEM_ENVIO} rodadas (ver publication_log)` }
            : { status: "pending", published_at: null }).eq("id", item.id);
        }
      } catch (innerErr) {
        await db
          .from("publication_queue")
          .update({
            status: "error",
            published_at: null,
            error_message: innerErr instanceof Error ? innerErr.message : String(innerErr),
          })
          .eq("id", item.id);
        result.errors.push(`campaign ${campaign.name}: ${innerErr}`);
      }
    } catch (err) {
      result.errors.push(`campaign ${campaign.name}: ${err}`);
    } finally {
      if (emEnvio.get(campaign.id) === minha) emEnvio.delete(campaign.id);
    }
  }

  return result;
}
