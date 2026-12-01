import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { dbServico } from "@/lib/em-alta/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/em-alta/fila { id, campaign_id } — o Bruno escolheu uma sugestão da aba Em alta: vira oferta (pela mesma
// porta dos coletores, /api/ingest, que cuida de dedup, link curto e foto) e entra na fila da campanha como item MANUAL
// (created_by preenchido: não come o teto do automático). Só admin/operator.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Faça login de novo" }, { status: 401 });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sdb = supabase as any;
  const { data: prof } = await sdb.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!["admin", "operator"].includes(prof?.role)) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  const b = await request.json().catch(() => ({}));
  const { data: it } = await sdb.from("em_alta").select("*").eq("id", String(b.id || "")).maybeSingle();
  if (!it) return NextResponse.json({ error: "Sugestão não encontrada" }, { status: 404 });
  if (!it.url || !it.afiliado_url || !["amazon", "shopee", "ml"].includes(it.plataforma)) return NextResponse.json({ error: "Essa sugestão ainda não tem oferta pronta (sem produto com link)" }, { status: 400 });
  const { data: camp } = await sdb.from("campaigns").select("id, perfil_id").eq("id", String(b.campaign_id || "")).maybeSingle();
  if (!camp) return NextResponse.json({ error: "Campanha não encontrada" }, { status: 404 });
  const { data: perfil } = await sdb.from("perfis").select("slug").eq("id", camp.perfil_id).maybeSingle();

  const porta = process.env.PORT || "3000";
  const r = await fetch(`http://127.0.0.1:${porta}/api/ingest`, {
    method: "POST", headers: { "content-type": "application/json", "x-ingest-secret": process.env.CRON_SECRET || "" },
    body: JSON.stringify({
      source: "manual", source_ref: `em_alta_${it.plataforma}_${it.chave}`.slice(0, 200), platform: it.plataforma, kind: "produto",
      url: it.url, affiliate_url: it.afiliado_url, title: it.titulo, image_url: it.imagem, price_current: it.preco ?? null,
      price_original: it.preco_de && it.preco && it.preco_de > it.preco ? it.preco_de : null,
      discount_pct: it.preco_de && it.preco && it.preco_de > it.preco ? Math.round((1 - it.preco / it.preco_de) * 100) : null,
      perfil: perfil?.slug ?? it.perfil, source_channel: "em alta",
      promo_meta: { em_alta: { fonte: it.fonte, lista: it.lista, termo: it.termo, subindo_google: it.subindo_google }, rating: it.nota ?? null },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.offer_id) return NextResponse.json({ error: "Não consegui criar a oferta: " + (j.error || j.skipped || r.status) }, { status: 502 });

  const db = dbServico();
  const { data: last } = await db.from("publication_queue").select("position").order("position", { ascending: false }).limit(1).maybeSingle();
  const { error: qErr } = await db.from("publication_queue").insert({ offer_id: j.offer_id, campaign_ids: [camp.id], position: ((last?.position ?? 0) as number) + 1, status: "pending", created_by: user.id });
  if (qErr) return NextResponse.json({ error: qErr.message }, { status: 500 });
  await db.from("offers").update({ status: "queued" }).eq("id", j.offer_id);
  await db.from("em_alta").update({ offer_id: j.offer_id, na_fila_em: new Date().toISOString() }).eq("id", it.id);
  return NextResponse.json({ ok: true, offer_id: j.offer_id });
}
