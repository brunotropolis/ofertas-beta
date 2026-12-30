/**
 * "Cupom do dia" pros posts de produto: o leitor do Telegram captura cupons gerais da loja
 * (ex.: Shopee "R$15 OFF acima de R$89", ML "SITE30 = R$30 OFF em R$299"). Pra um produto,
 * escolhe o cupom de LOJA INTEIRA de hoje que vale pro preço e dá o maior desconto.
 * Cupom de categoria/itens selecionados nunca entra (não dá pra garantir que vale pro produto).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export interface CupomDia {
  loja: string; // shopee | ml
  code: string;
  regra: string; // "R$30 OFF acima de R$299"
  min: number; // valor mínimo do pedido
  fixo: number | null; // R$ OFF
  pct: number | null; // % OFF
  max: number | null; // teto do % OFF
  cond: "full" | "oficial" | null; // cupom restrito a entregas Full / lojas oficiais
}

const CATEGORIA = /selecionad|itens|categoria|produtos? |moda|beleza|casa|decor|brinq|crian|eletr|celular|pet|mercado\b|supermercado|livro|games?|esporte|ferrament|autom|bebidas?|jogos|ver[aã]o|primeira compra|novos? usu[aá]rios?|app\b/i;
/**
 * 29/12: MELIGARNIER (aviso "para Beleza", o título se perdeu no leitor) colou num kit de maquiagem infantil, num pote de
 * leite e num bebê conforto. Código que leva nome de marca ou de departamento não vale pra loja inteira.
 */
const CODIGO_RESTRITO = /GARNIER|LOREAL|MAYBELLINE|ELSEVE|KERASTASE|REDKEN|NIVEA|CETAPHIL|ISDIN|LAROCHE|AVENE|DARROW|MANTECORP|SECULUS|LOGITECH|SKINCARE|TECH|CONSTRU|FERRAMENTA|VEIC|AUTOMELI|OFFAUTO|AUTOEMOTO|MUNDOAUTO|GARAGEM|CAPACETE|MODA|FASHION|GAMER|PANETTONE/;
export const codigoRestrito = (code: string) => CODIGO_RESTRITO.test(code.toUpperCase());
/** "em Beleza", "para Moda & Bem-Estar", "válido em Decoração": o cupom é de um departamento, não da loja */
const DEPARTAMENTO = /(?:^|\s)(?:em|para)\s+(?:produtos\s+(?:de|para)\s+)?(?:beleza|moda|decora|casa\b|m[oó]veis|eletr[oô]|eletros|celular|inform[aá]tica|supermercado|mercado\b(?!\s+livre)|esporte|games?\b|auto\b|automot|ferrament|pet\b|bebidas?|constru|perfum|maquiagem|skincare)/i;
const money = (s: string) => parseFloat(s.replace(/\./g, "").replace(",", "."));

const brl = (n: number) => "R$" + (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(".", ","));

function parseRegra(line: string): Omit<CupomDia, "loja" | "code"> | null {
  const cond: CupomDia["cond"] = /\bfull\b/i.test(line) ? "full" : /lojas? oficia/i.test(line) ? "oficial" : null;
  if (CATEGORIA.test(line.replace(/lojas? oficia\w*|entregas? full/gi, ""))) return null;
  const min = line.match(/(?:acima de|em compras? (?:acima|a partir) de|a partir de|\bem)\s*R\$\s*([\d.]+(?:,\d{1,2})?)/i);
  // 24/12: os canais também escrevem "R$40 acima de R$399", sem o OFF (MELI8W, OXMELI, MELI5L nunca eram lidos)
  const fixo = line.match(/R\$\s*([\d.]+(?:,\d{1,2})?)\s*(?:de\s*)?OFF/i)
    ?? line.match(/R\$\s*([\d.]+(?:,\d{1,2})?)\s*(?=(?:acima|a partir) de|em compras? (?:acima|a partir))/i);
  const pct = line.match(/(\d{1,2})\s*%\s*(?:de\s*)?(?:OFF|desconto)/i);
  const max = line.match(/(?:m[aá]x(?:imo)?\.?|limit(?:e|ado)(?: a)?(?: de)?)\s*R\$\s*([\d.]+(?:,\d{1,2})?)/i);
  if (!min || (!fixo && !pct)) return null;
  const r = { min: money(min[1]), fixo: fixo ? money(fixo[1]) : null, pct: !fixo && pct ? +pct[1] : null, max: max ? money(max[1]) : null };
  // frase limpa e padronizada (o texto do canal vem com "acesse o link", ":" etc.)
  const regra = (r.fixo ? `${brl(r.fixo)} OFF acima de ${brl(r.min)}` : `${r.pct}% OFF acima de ${brl(r.min)}${r.max ? ` (máx ${brl(r.max)})` : ""}`)
    + (cond === "full" ? " em entregas Full" : cond === "oficial" ? " em lojas oficiais" : "");
  return { regra, cond, ...r };
}

const PERFIL_MATERNAS = "8e8332fa-ebd8-41d5-948f-21bb6cd27a97";
/**
 * 27/12: o MELIL9 saiu às 10h07 no aviso das Maternas como se valesse pra tudo. Um canal dizia "Válido em Decoração e
 * Eletros" (o leitor mandou pro Lar) e outro repetiu o código sem dizer nada (caiu nas Maternas). Código que um canal
 * marcou como de casa ou beleza (post de 1 código só, no perfil Lar ou Mãe) não vale como cupom geral.
 * Post com vários códigos não conta: não dá pra saber qual deles é o da categoria.
 */
export async function codigosDeCategoria(db: SupabaseClient): Promise<Set<string>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (db as any).from("offers").select("platform, coupon_code, coupon_meta")
    .in("source", ["telegram", "whatsapp"]).eq("kind", "cupom").in("platform", ["shopee", "ml"])
    // 27/12: ou a marca que o leitor manda quando a categoria não é de nenhum grupo nosso (moda, games...)
    .or(`perfil_id.neq.${PERFIL_MATERNAS},coupon_meta->>so_categoria.eq.true`)
    .gte("created_at", new Date(Date.now() - 24 * 3600_000).toISOString()).limit(300);
  const out = new Set<string>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const o of (data ?? []) as any[]) {
    const ks: string[] = o.coupon_meta?.codes?.length ? o.coupon_meta.codes : o.coupon_code ? [o.coupon_code] : [];
    // 29/12: aviso com o departamento no título ("Cupons Mercado Livre para Beleza") vale pra todos os códigos dele
    if (ks.length === 1 || o.coupon_meta?.departamento) for (const k of ks) out.add(`${o.platform}:${String(k).toUpperCase()}`);
  }
  return out;
}

/** Cupons gerais capturados nas últimas 24h, por loja (deduplicados por código). */
export async function loadCuponsDoDia(db: SupabaseClient): Promise<CupomDia[]> {
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (db as any)
    .from("offers")
    .select("platform, coupon_code, coupon_meta, extra_text, created_at")
    .eq("source", "telegram")
    .eq("kind", "cupom")
    .in("platform", ["shopee", "ml"])
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(200);
  // 24/12: um canal diz a categoria ("15% OFF acima de R$159, limite R$40 (Beleza)") e outro repete o mesmo cupom sem
  // dizer (1MELIW). Benefício que alguém marcou como de categoria não entra como cupom de loja inteira.
  const benef = (l: string) => { const n = [...l.matchAll(/(\d{1,2})\s*%|R\$\s*([\d.]+)/g)].map((m) => (m[1] ? m[1] + "%" : m[2].replace(/\./g, ""))); return n.length >= 3 ? n.join("|") : null; };
  const deCategoria = new Set<string>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const o of (data ?? []) as any[]) for (const l of String(o.coupon_meta?.regra || o.extra_text || "").split("\n")) {
    const b = CATEGORIA.test(l.replace(/lojas? oficia\w*|entregas? full/gi, "")) ? benef(l) : null;
    if (b) deCategoria.add(`${o.platform}:${b}`);
  }
  const soCategoria = await codigosDeCategoria(db);
  // 29/12 (PRECOESPECIAL30 colado numa cadeira de R$ 403): um canal disse "produtos selecionados" e outro repetiu o código
  // sem dizer. Código que algum canal marcou assim não vale como cupom de loja inteira.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const o of (data ?? []) as any[]) if (o.coupon_meta?.selecionados) for (const k of o.coupon_meta.codes ?? []) soCategoria.add(`${o.platform}:${String(k).toUpperCase()}`);
  // 29/12: um canal escreve o departamento na linha do código ("15% OFF máx R$40 em Beleza: 1MELIW") e outro repete o
  // código sem dizer. Vale o aviso que diz: o código não cola em produto nenhum.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const o of (data ?? []) as any[]) for (const l of String(o.coupon_meta?.regra || o.extra_text || "").split("\n"))
    if (DEPARTAMENTO.test(l)) for (const k of o.coupon_meta?.codes ?? []) if (l.toUpperCase().includes(String(k).toUpperCase())) soCategoria.add(`${o.platform}:${String(k).toUpperCase()}`);
  const out = new Map<string, CupomDia>();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const o of (data ?? []) as any[]) {
    // 21/12 (Garimpeira, Bruno: "se o cupom estiver vencido não sai"): código geral da Shopee só até 6h depois do canal.
    // Medido em dezembro: 23 de 49 posts da Shopee levaram código de mais de 6h, quando a maioria já tinha sumido.
    // 24/12 (Bruno: "pode limitar sim"): o mesmo limite pro Mercado Livre, que usava código de até 24h.
    if (Date.now() - new Date(o.created_at).getTime() > 6 * 3600_000) continue;
    const codes: string[] = o.coupon_meta?.codes?.length ? o.coupon_meta.codes : o.coupon_code ? [o.coupon_code] : [];
    const lines: string[] = String(o.coupon_meta?.regra || o.extra_text || "").split("\n").map((l: string) => l.trim()).filter(Boolean);
    codes.forEach((code, i) => {
      if (out.has(`${o.platform}:${code}`) || codigoRestrito(String(code)) || soCategoria.has(`${o.platform}:${String(code).toUpperCase()}`)) return;
      // regra do código: mesma posição quando bate 1:1; senão a linha que cita o código; senão (1 código) a 1ª regra válida
      // 27/12: post com vários descontos e 1 código só (os outros se perderam) não diz qual desconto é o dele: não adivinha
      const varios = new Set(lines.map((l) => l.match(/(?:R\$\s*[\d.]+|\d{1,2}\s*%)\s*(?:de\s*)?OFF/i)?.[0].replace(/\s/g, "").toUpperCase()).filter(Boolean)).size > 1;
      const own = lines.find((l) => l.includes(code)) || (lines.length === codes.length ? lines[i] : codes.length === 1 && !varios ? lines.find((l) => parseRegra(l)) : undefined);
      const bn = own ? benef(own.replace(code, "")) : null;
      if (bn && deCategoria.has(`${o.platform}:${bn}`)) return;
      const r = own ? parseRegra(own.replace(code, "")) : null;
      if (!r) return;
      // restrição também pelo nome do código (o canal nem sempre escreve "entregas Full"/"lojas oficiais")
      const cond = r.cond ?? (/FULL/.test(code) ? "full" : /OFICIA/.test(code) ? "oficial" : null);
      const regra = r.cond || !cond ? r.regra : r.regra + (cond === "full" ? " em entregas Full" : " em lojas oficiais");
      out.set(`${o.platform}:${code}`, { loja: o.platform, code, ...r, cond, regra });
    });
  }
  return [...out.values()];
}

const desconto = (c: CupomDia, price: number) =>
  c.fixo ?? (c.pct ? Math.min((price * c.pct) / 100, c.max ?? Infinity) : 0);

/** Melhor cupom que vale pro produto (loja certa, preço ≥ mínimo). */
export function melhorCupom(
  cupons: CupomDia[], platform: string | null | undefined, price: number | null | undefined,
  promo?: { full?: boolean; loja_oficial?: boolean } | null,
): CupomDia | null {
  if (!platform || !price) return null;
  const ok = cupons.filter((c) => c.loja === platform && price >= c.min
    && (c.cond !== "full" || !!promo?.full) && (c.cond !== "oficial" || !!promo?.loja_oficial));
  if (!ok.length) return null;
  return ok.sort((a, b) => desconto(b, price) - desconto(a, price))[0];
}

// 21/Dez: "CUPOM NATURA + DESCONTO PROGRESSIVO ... 15% OFF: DEZEMBRO" virava cupom PROGRESSIVO (17 a 21/12, código que
// não existe). Os códigos da Natura são palavra comum (JUNHO, VIDA, DEZEMBRO), que o codigoValido barra: por isso o
// código sai da linha que fala do cupom, depois dos dois pontos. Sem código claro, o post vai sem cupom.
const NAO_E_CODIGO_NATURA = new Set(["PROGRESSIVO", "NATURA", "AVON", "DESCONTO", "CUPOM", "OFF", "FRETE", "GRATIS"]);
export function codigoNatura(meta: { codes?: string[]; regra?: string } | null | undefined, codigo?: string | null): string | null {
  for (const l of (meta?.regra || "").split("\n")) {
    if (!/cupom|c[oó]digo|🎟|🏷/iu.test(l)) continue;
    const c = l.match(/:\s*\*?([A-Z0-9]{3,20})\*?\s*$/)?.[1];
    if (c && /[A-Z]/.test(c) && !NAO_E_CODIGO_NATURA.has(c)) return c;
  }
  return [...(meta?.codes ?? []), codigo ?? ""].find((c) => c && !NAO_E_CODIGO_NATURA.has(c.toUpperCase())) ?? null;
}

/**
 * 16/Dez (Garimpeira): a equipe punha cupom em 82% dos posts de Natura (NATURAOFF, OFFQUINZE, PROGRESSIVO...);
 * o robô, em 8%. Cupom Natura vale pra loja inteira da consultoria: pega o mais novo capturado nos últimos 5 dias.
 */
export async function cupomNatura(db: SupabaseClient): Promise<string | null> {
  return (await cupomNaturaInfo(db))?.code ?? null;
}

/** 21/12 noite: % do cupom lido da linha dele ("ganhe 15% OFF: DEZEMBRO"), pro post mostrar o preço já com o cupom
 *  (os canais mostram 15% a menos). Sem % na linha, null (o post sai só com o código). */
export function pctCupomNatura(regra: string | null | undefined, code: string): number | null {
  for (const l of (regra || "").split("\n")) {
    if (!l.toUpperCase().includes(code.toUpperCase())) continue;
    const m = l.match(/(\d{1,2})\s*%/);
    if (m && +m[1] >= 5 && +m[1] <= 40) return +m[1];
  }
  return null;
}

export async function cupomNaturaInfo(db: SupabaseClient): Promise<{ code: string; pct: number | null } | null> {
  const since = new Date(Date.now() - 5 * 24 * 3600_000).toISOString();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (db as any)
    .from("offers").select("coupon_code, coupon_meta, created_at")
    .eq("kind", "cupom").eq("coupon_meta->>loja", "natura").gte("created_at", since)
    .order("created_at", { ascending: false }).limit(10);
  for (const o of (data ?? []) as { coupon_code?: string | null; created_at?: string; coupon_meta?: { codes?: string[]; regra?: string; validade_fim?: string | null } | null }[]) {
    // 21/12 noite (revisão): respeita a validade que o leitor grava (Oferta da Madrugada fecha às 10h do dia seguinte e
    // ficava colada até 5 dias); MLMADRUGADA sem validade gravada vale 16h
    const fim = o.coupon_meta?.validade_fim ? new Date(o.coupon_meta.validade_fim).getTime() : null;
    if (fim && fim < Date.now()) continue;
    if (!fim && /MADRUGADA/i.test(`${o.coupon_code ?? ""} ${(o.coupon_meta?.codes ?? []).join(" ")}`) && Date.now() - new Date(o.created_at ?? 0).getTime() > 16 * 3600_000) continue;
    const c = codigoNatura(o.coupon_meta, o.coupon_code);
    if (c) return { code: c, pct: pctCupomNatura(o.coupon_meta?.regra, c) };
  }
  return null;
}
