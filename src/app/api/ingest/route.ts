import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { parseOrError } from "@/lib/schemas";
import { createHash } from "crypto";
import { codigoComRegra, codigoDaPagina } from "@/lib/auto-categorias";
import { ehMagalu, lerMagalu, magaluAfiliado, magaluCaminho, pedirLeituraMagalu, urlMagalu } from "@/lib/magalu";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/ingest — porta de entrada das FONTES AUTOMÁTICAS (Sprint 5).
 *
 * Qualquer monitor externo (bot Telegram, monitor WhatsApp, coletor de API)
 * chama aqui pra registrar uma oferta capturada. Server-to-server:
 *   header  x-ingest-secret: <INGEST_SECRET ou CRON_SECRET>
 *
 * Comportamento:
 *   - Dedup por (source, source_ref) quando source_ref vem; senão por url nas últimas 24h.
 *     Oferta repetida → 200 { deduped: true } sem recriar.
 *   - Cria a oferta com status 'draft' (fica na aba Publicações pra curadoria).
 *   - Se vier campaign_ids → enfileira direto (status 'queued' + item na fila).
 *
 * Assim o app não precisa alcançar Telegram/WhatsApp/API: as fontes empurram pra cá.
 */

const IngestSchema = z.object({
  source: z.enum(["telegram", "whatsapp", "auto", "manual"]).default("auto"),
  source_ref: z.string().max(200).nullable().optional(),
  platform: z.enum(["amazon", "shopee", "ml", "magalu"]).nullable().optional(),
  url: z.string().url().max(2048),
  affiliate_url: z.string().url().max(2048).nullable().optional(),
  title: z.string().max(500).nullable().optional(),
  price_current: z.number().nonnegative().nullable().optional(),
  price_original: z.number().nonnegative().nullable().optional(),
  discount_pct: z.number().int().min(0).max(100).nullable().optional(),
  image_url: z.string().url().max(2048).nullable().optional(),
  caption: z.string().max(2000).nullable().optional(),
  extra_text: z.string().max(2000).nullable().optional(),
  campaign_ids: z.array(z.string().uuid()).optional(),
  perfil: z.string().max(80).nullable().optional(), // slug do perfil (ex: "ofertas-maternas")
  // Telegram / cupom
  kind: z.enum(["produto", "cupom"]).default("produto"),
  coupon_code: z.string().max(60).nullable().optional(),
  coupon_meta: z.record(z.string(), z.unknown()).nullable().optional(),
  source_channel: z.string().max(120).nullable().optional(),
  promo_meta: z.record(z.string(), z.unknown()).nullable().optional(),
});

// Código curto estável: letra da plataforma + 6 chars base36 do hash (mesma entrada → mesmo slug).
function shortSlug(prefix: string, key: string): string {
  const n = parseInt(createHash("sha1").update(key).digest("hex").slice(0, 10), 16);
  return prefix + n.toString(36).padStart(6, "0").slice(-6);
}

function authorized(request: Request): boolean {
  const provided = request.headers.get("x-ingest-secret");
  if (!provided) return false;
  const ingest = process.env.INGEST_SECRET;
  const cron = process.env.CRON_SECRET;
  return (!!ingest && provided === ingest) || (!!cron && provided === cron);
}

export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY não configurado" }, { status: 503 });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) as any;

  const raw = await request.json().catch(() => ({}));
  const parsed = parseOrError(IngestSchema, raw);
  if (!parsed.ok) return NextResponse.json(parsed.error, { status: 400 });
  const p = parsed.data;
  // Shopee: o "% OFF" (priceDiscountRate) é sobre o preço cheio da loja, não sobre o preço da variação mais cara
  // que o coletor mandava como price_original (dava "72% OFF" com "Custa" quase igual ao preço). 10/Out.
  if (p.platform === "shopee" && p.discount_pct && p.price_current && p.discount_pct < 95) {
    const cheio = Math.round((p.price_current / (1 - p.discount_pct / 100)) * 100) / 100;
    if (!p.price_original || Math.abs(Math.round((1 - p.price_current / p.price_original) * 100) - p.discount_pct) > 3) {
      p.price_original = cheio;
    }
  }

  // ── Dedup ──────────────────────────────────────────────────────────────
  if (p.source_ref) {
    const { data: dup } = await db
      .from("offers")
      .select("id, status, promo_meta")
      .eq("source", p.source)
      .eq("source_ref", p.source_ref)
      .maybeSingle();
    if (dup) {
      // coletor trouxe o mesmo produto de novo: refresca preço e gatilhos enquanto não foi publicado
      if (p.source === "auto" && (dup.status === "draft" || dup.status === "queued")) {
        const patch: Record<string, unknown> = {};
        if (p.price_current != null) patch.price_current = p.price_current;
        if (p.price_original !== undefined) patch.price_original = p.price_original ?? null;
        if (p.discount_pct != null) patch.discount_pct = p.discount_pct;
        if (p.promo_meta) patch.promo_meta = { ...(dup.promo_meta || {}), ...p.promo_meta };
        if (Object.keys(patch).length) await db.from("offers").update(patch).eq("id", dup.id);
        return NextResponse.json({ deduped: true, refreshed: Object.keys(patch).length > 0, offer_id: dup.id });
      }
      return NextResponse.json({ deduped: true, offer_id: dup.id });
    }
  } else {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { data: dup } = await db
      .from("offers")
      .select("id")
      .eq("url", p.url)
      .gte("created_at", since)
      .limit(1)
      .maybeSingle();
    if (dup) return NextResponse.json({ deduped: true, offer_id: dup.id });
  }

  // Post feito PRA AFILIADO ("Sextou, Afiliado(a)!", aviso de comissão) nunca entra: saiu um nos 170 grupos em
  // 23/Out vindo do @afiliadosshopeebroficial. 2ª trava (a 1ª é no leitor).
  if (/afiliad[oa]s?\b|afiliad[oa]\(a\)|\bcomiss(?:[aã]o|[oõ]es)\b|programa de afiliad|seus links/i.test(`${p.title ?? ""}\n${p.extra_text ?? ""}`)) {
    return NextResponse.json({ skipped: "post_pra_afiliado" });
  }
  // produto proibido pros grupos (adulto, arma, cigarro/vape, aposta...) — vale pra TODAS as fontes (26/Out).
  // Mesma lista do leitor (scripts/telegram-leitor.core.js PROIBIDO).
  if (/\bsex(?:o|y| ?shop|ual\w*)\b|er[oó]tic|consolo|vibrador|p[eê]nis|lubrificante [ií]ntimo|fetiche|bdsm|preservativo|camisinha|pornogr|\bxxx\b|\barma\b|pistola|rev[oó]lver|muni[cç][aã]o|soco ingl[eê]s|canivete|faca t[aá]tica|cigarr|\bvape\b|narguil|tabaco|maconha|cannabis|anabolizante|esteroide|abortiv|cytotec|cassino|\baposta/i.test(`${p.title ?? ""}\n${p.extra_text ?? ""}`)) {
    return NextResponse.json({ skipped: "produto_proibido" });
  }

  // ── Resolve perfil (slug → id) ───────────────────────────────────────────
  let perfilId: string | null = null;
  let shortDomain = "manualdorecemnascido.com.br"; // padrão (marca-mãe)
  // perfil com domínio próprio: o dispatcher encurta na hora de postar (garantirLinkCurto). Encurtar aqui
  // gravava 1 slug por oferta coletada, postada ou não, e estourava o limite de gravações do KV (30/Out).
  let encurtaNoPost = false;
  let vitrineMagalu: string | null = null;
  if (p.perfil) {
    const { data: perfilRow } = await db
      .from("perfis")
      .select("id, short_domain, afiliados")
      .eq("slug", p.perfil)
      .maybeSingle();
    perfilId = perfilRow?.id ?? null;
    vitrineMagalu = (perfilRow?.afiliados as { magalu?: string } | null)?.magalu ?? null;
    if (perfilRow?.short_domain) { shortDomain = perfilRow.short_domain as string; encurtaNoPost = true; }
  }

  // ── Magalu (20/Nov): link de qualquer afiliado/página vira o da vitrine do perfil; o Chrome do operador lê
  //    título/foto/preço depois (o site bloqueia servidor). Perfil sem vitrine Magalu = não entra.
  let pedirMagalu: { sku: string; caminho: string } | null = null;
  // 26/Nov (Bruno: "pq não estão indo os cupons da magalu para os grupos"): o cupom Magalu do leitor vem com
  // platform "magalu" e o link da VITRINE (não de produto); caía aqui e saía como "link_magalu_sem_produto".
  // Cupom pula a leitura de produto e segue com o link da vitrine que o leitor já montou.
  if (p.kind !== "cupom" && (p.platform === "magalu" || (p.kind === "produto" && ehMagalu(p.affiliate_url || p.url)))) {
    if (!vitrineMagalu) return NextResponse.json({ skipped: "perfil_sem_vitrine_magalu" });
    const c = await magaluCaminho(p.affiliate_url || p.url);
    if (!c) return NextResponse.json({ skipped: "link_magalu_sem_produto" });
    p.platform = "magalu";
    p.url = urlMagalu(c.caminho);
    p.affiliate_url = magaluAfiliado(c.caminho, vitrineMagalu);
    pedirMagalu = c;
    // produto já lido pelo Chrome: foto, título e preço da loja entram na hora
    const l = await lerMagalu(db, c.sku);
    if (l?.disponivel === false) return NextResponse.json({ skipped: "magalu_sem_estoque" });
    if (l) {
      if (!p.image_url && l.imagem) p.image_url = l.imagem;
      if (!p.title && l.titulo) p.title = l.titulo;
      if (l.preco) {
        p.price_current = l.preco;
        const de = l.preco_de && l.preco_de > l.preco * 1.02 ? l.preco_de : null;
        p.price_original = de;
        p.discount_pct = de ? Math.round((1 - l.preco / de) * 100) : null;
      }
    }
  }

  // ── Encurta link Amazon (URL longa) via worker utm-redirector ────────────
  // Amazon manda a URL inteira (?tag=...&linkCode=osi&th=1&psc=1). Encurta pra
  // manualdorecemnascido.com.br/l/amz<ASIN> (302 → URL completa, tag preservada).
  // Best-effort: qualquer falha mantém a URL completa. ML(meli.la)/Shopee já vêm curtos.
  let affiliateUrl = p.affiliate_url || p.url;
  const isAmazon = p.platform === "amazon" || /(^|\.)amazon\.com/.test((() => { try { return new URL(affiliateUrl).hostname; } catch { return ""; } })());
  if (!encurtaNoPost && isAmazon && /amazon\.com/.test(affiliateUrl) && process.env.UTM_WORKER_SECRET) {
    const asin =
      (p.source_ref?.replace(/^amazon_/, "") || "").match(/^[A-Z0-9]{8,12}$/)?.[0] ||
      affiliateUrl.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{8,12})/)?.[1] ||
      null;
    if (asin) {
      try {
        const slug = shortSlug("a", asin); // ex.: a8k2j3x (antes amz<ASIN>, longo)
        const reg = await fetch("https://manualdorecemnascido.com.br/_utmapi/register", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Worker-Secret": process.env.UTM_WORKER_SECRET,
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          },
          body: JSON.stringify({ slug, url: affiliateUrl, description: "amazon ingest", hidden: true }),
        });
        if (reg.ok) affiliateUrl = `https://${shortDomain}/l/${slug}`;
      } catch {
        /* mantém a URL completa */
      }
    }
  }

  // ── Telegram: todo link (ML, Shopee, cupom) também sai no domínio da marca ─
  // <short_domain>/l/t<hash> → 302 pro NOSSO link de afiliado (meli.la, s.shopee, vitrine ML).
  // Slug = hash da URL (mesma URL → mesmo slug). Oculto no utm-builder. Best-effort.
  if (!encurtaNoPost && p.source === "telegram" && process.env.UTM_WORKER_SECRET && !affiliateUrl.includes(`${shortDomain}/l/`)) {
    try {
      const slug = shortSlug(p.kind === "cupom" ? "c" : p.platform === "shopee" ? "s" : "m", affiliateUrl);
      const reg = await fetch("https://manualdorecemnascido.com.br/_utmapi/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Worker-Secret": process.env.UTM_WORKER_SECRET,
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        },
        body: JSON.stringify({ slug, url: affiliateUrl, description: "telegram ingest", hidden: true }),
      });
      if (reg.ok) affiliateUrl = `https://${shortDomain}/l/${slug}`;
    } catch {
      /* mantém o link original */
    }
  }

  // ── Cupom: limpa "códigos" que são palavra da frase do canal (ESGOTANDO, NESSE, NCIO…)
  //    e usa a arte da loja como foto (cupom não tem produto → card e post ficavam sem imagem) ──
  if (p.kind === "cupom") {
    const meta = (p.coupon_meta ?? {}) as { codes?: string[]; loja?: string; lista?: { codigo?: string | null }[]; regra?: string | null };
    const brutos = (meta.codes?.length ? meta.codes : p.coupon_code ? [p.coupon_code] : []).map((c) => String(c).toUpperCase());
    const daPagina = new Set((Array.isArray(meta.lista) ? meta.lista : []).map((it) => String(it?.codigo ?? "").toUpperCase()).filter(Boolean));
    const bons = [...new Set(brutos.filter((k) => (daPagina.has(k) ? codigoDaPagina(k) : codigoComRegra(k, meta.regra))))];
    p.coupon_meta = { ...meta, codes: bons };
    p.coupon_code = bons[0] ?? null;
    if (!p.image_url) p.image_url = imagemCupom(meta.loja || p.platform);
  }

  // ── Cria oferta ─────────────────────────────────────────────────────────
  const willQueue = !!p.campaign_ids?.length;
  const { data: offer, error: offerErr } = await db
    .from("offers")
    .insert({
      source: p.source,
      source_ref: p.source_ref ?? null,
      platform: p.platform ?? null,
      url: p.url,
      affiliate_url: affiliateUrl,
      title: p.title ?? null,
      price_current: p.price_current ?? null,
      price_original: p.price_original ?? null,
      discount_pct: p.discount_pct ?? null,
      image_url: p.image_url ?? null,
      ai_caption: p.caption ?? null,
      extra_text: p.extra_text ?? null,
      perfil_id: perfilId,
      kind: p.kind,
      coupon_code: p.coupon_code ?? null,
      coupon_meta: p.coupon_meta ?? null,
      source_channel: p.source_channel ?? null,
      promo_meta: p.promo_meta ?? null,
      status: willQueue ? "queued" : "draft",
    })
    .select()
    .single();

  if (offerErr) return NextResponse.json({ error: offerErr.message }, { status: 500 });
  if (pedirMagalu) await pedirLeituraMagalu(db, pedirMagalu.sku, pedirMagalu.caminho);

  // ── Auto-enfileira se veio campaign_ids ──────────────────────────────────
  if (willQueue) {
    const { data: lastItem } = await db
      .from("publication_queue")
      .select("position")
      .order("position", { ascending: false })
      .limit(1)
      .maybeSingle();
    const nextPosition = ((lastItem?.position ?? 0) as number) + 1;

    await db.from("publication_queue").insert({
      offer_id: offer.id,
      campaign_ids: p.campaign_ids,
      position: nextPosition,
      status: "pending",
    });
  }

  return NextResponse.json({ ok: true, offer_id: offer.id, queued: willQueue }, { status: 201 });
}

export async function GET() {
  return NextResponse.json({ error: "use POST com header x-ingest-secret" }, { status: 405 });
}

/** arte de cupom por loja (public/cupons/*.png) — foto do card e do post de cupom */
function imagemCupom(loja: string | null | undefined): string | null {
  // 25/Nov: cupom Magalu ficava com a arte do ML. 26/Nov (Bruno: "manda ver no cupom da magalu"): arte própria aprovada.
  const k = loja === "shopee" || loja === "amazon" || loja === "magalu" ? loja : "ml";
  return `https://app.buscadorgeek.com.br/cupons/${k}.png`;
}
