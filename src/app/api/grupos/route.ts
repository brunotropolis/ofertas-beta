import { createClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/**
 * 30/11 · Aba Grupos (Bruno: "quem vende mais, quem tem mais cliques, taxa de conversão e tudo mais").
 * Fontes: link_cliques (cliques do encurtador lnks.app.br, sem robô) + link_slugs (slug > oferta)
 * + affiliate_sales Shopee (utm "<grupo>-<campanha>", grupo 0 = link direto) + afiliado_etiquetas_diario
 * (ML/Amazon por etiqueta: metade lnks = mrnoflnks, metade direta = asofertasmaternas / mrnofmaternas-20).
 * GET /api/grupos?dias=7
 */
async function todas(q: () => Any, max = 20000): Promise<Any[]> {
  const out: Any[] = [];
  for (let de = 0; de < max; de += 1000) {
    const { data, error } = await q().range(de, de + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const db = supabase as Any;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const dias = Math.min(60, Math.max(1, Number(new URL(request.url).searchParams.get("dias")) || 7));
  const desde = new Date(Date.now() - dias * 86400_000);
  const desdeIso = desde.toISOString();
  const desdeDia = new Date(desde.getTime() - 3 * 3600e3).toISOString().slice(0, 10);

  try {
    const [cliques, vendasShopee, etiquetas, grupos, campanhas] = await Promise.all([
      todas(() => db.from("link_cliques").select("slug, grupo, campanha, loja, clicked_at").eq("bot", false).not("loja", "is", null).gte("clicked_at", desdeIso).order("id")),
      todas(() => db.from("affiliate_sales").select("utm, commission, units, gross_value, product_name, sold_at, status").eq("source", "shopee").gte("sold_at", desdeIso).order("external_id")),
      todas(() => db.from("afiliado_etiquetas_diario").select("fonte, tag, dia, cliques, vendas, comissao").gte("dia", desdeDia).in("tag", ["mrnoflnks", "asofertasmaternas", "mrnofmaternas-20", "mrnoflnks-20"])),
      todas(() => db.from("campaign_groups").select("group_jid, group_name, campaign_id").eq("is_enabled", true)),
      todas(() => db.from("campaigns").select("id, name")),
    ]);

    // nome do grupo pela marca usada no link (#N das Maternas, senão "x"+6 últimos dígitos do jid)
    const nomeCamp = new Map(campanhas.map((c: Any) => [c.id, c.name]));
    const nomeGrupo = new Map<string, string>();
    for (const g of grupos) {
      const n = (g.group_name || "").match(/^As Ofertas Maternas\s*#\s*(\d+)/i)?.[1];
      const marca = n ?? "x" + String(g.group_jid).replace(/\D/g, "").slice(-6);
      if (!nomeGrupo.has(marca)) nomeGrupo.set(marca, `${g.group_name}${n ? "" : ` (${nomeCamp.get(g.campaign_id) ?? ""})`}`);
    }

    type Linha = { grupo: string; nome: string; cliques: number; porLoja: Record<string, number>; vendasShopee: number; comissaoShopee: number };
    const porGrupo = new Map<string, Linha>();
    const linha = (g: string) => {
      if (!porGrupo.has(g)) porGrupo.set(g, { grupo: g, nome: nomeGrupo.get(g) ?? `grupo ${g}`, cliques: 0, porLoja: {}, vendasShopee: 0, comissaoShopee: 0 });
      return porGrupo.get(g)!;
    };
    const porLoja: Record<string, number> = {};
    const porSlug = new Map<string, number>();
    const porHora = Array(24).fill(0);
    for (const c of cliques) {
      const g = c.grupo || "?";
      const l = linha(g); l.cliques++; l.porLoja[c.loja] = (l.porLoja[c.loja] ?? 0) + 1;
      porLoja[c.loja] = (porLoja[c.loja] ?? 0) + 1;
      porSlug.set(c.slug, (porSlug.get(c.slug) ?? 0) + 1);
      porHora[(new Date(Date.parse(c.clicked_at) - 3 * 3600e3)).getUTCHours()]++;
    }

    // Shopee: utm "<grupo>-<campanha>---": grupo 0 = metade com link direto
    const shopeeMetade = { lnks: { vendas: 0, comissao: 0 }, direto: { vendas: 0, comissao: 0 } };
    for (const v of vendasShopee) {
      if (/cancel/i.test(v.status || "")) continue;
      const m = String(v.utm || "").match(/^(x?\d+)-([a-z]+)/);
      if (!m) continue;
      const qtd = Number(v.units) || 1, com = Number(v.commission) || 0;
      if (m[1] === "0") { shopeeMetade.direto.vendas += qtd; shopeeMetade.direto.comissao += com; continue; }
      shopeeMetade.lnks.vendas += qtd; shopeeMetade.lnks.comissao += com;
      const l = linha(m[1]); l.vendasShopee += qtd; l.comissaoShopee += com;
    }

    // ML e Amazon: etiqueta da metade lnks x etiqueta da metade direta
    const soma = (fonte: string, tag: string) => etiquetas.filter((e: Any) => e.fonte === fonte && e.tag === tag)
      .reduce((a: Any, e: Any) => ({ cliques: a.cliques + (e.cliques || 0), vendas: a.vendas + (e.vendas || 0), comissao: a.comissao + Number(e.comissao || 0) }), { cliques: 0, vendas: 0, comissao: 0 });
    const metades = {
      ml: { lnks: soma("ml", "mrnoflnks"), direto: soma("ml", "asofertasmaternas") },
      amazon: { lnks: soma("amazon", "mrnoflnks-20"), direto: soma("amazon", "mrnofmaternas-20"), aviso: "a etiqueta da metade lnks na Amazon ainda não existe (precisa do login de associado)" },
      shopee: shopeeMetade,
    };

    // produtos mais clicados
    const topSlugs = [...porSlug.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
    const { data: slugs } = topSlugs.length ? await db.from("link_slugs").select("slug, offer_id, loja").in("slug", topSlugs.map(([s]) => s)) : { data: [] };
    const ofIds = (slugs ?? []).map((s: Any) => s.offer_id).filter(Boolean);
    const { data: ofs } = ofIds.length ? await db.from("offers").select("id, title, image_url, price_current").in("id", ofIds) : { data: [] };
    const ofMap = new Map((ofs ?? []).map((o: Any) => [o.id, o]));
    const slMap = new Map((slugs ?? []).map((s: Any) => [s.slug, s]));
    const produtos = topSlugs.map(([slug, n]) => {
      const s: Any = slMap.get(slug); const o: Any = s ? ofMap.get(s.offer_id) : null;
      return { slug, cliques: n, loja: s?.loja ?? null, titulo: o?.title ?? null, imagem: o?.image_url ?? null, preco: o?.price_current ?? null };
    });

    const ranking = [...porGrupo.values()].map((l) => ({ ...l, conversaoShopee: (l.porLoja.shope ?? 0) ? l.vendasShopee / l.porLoja.shope : null }))
      .sort((a, b) => b.comissaoShopee - a.comissaoShopee || b.cliques - a.cliques);

    return NextResponse.json({ dias, totalCliques: cliques.length, porLoja, porHora, ranking, produtos, metades });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
