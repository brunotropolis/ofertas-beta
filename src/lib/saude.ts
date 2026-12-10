/**
 * Saúde do que é do PERFIL (vale pra todas as campanhas dele) — usado pela tela de Campanhas
 * (GET /api/perfis/[id]/saude) e pelo alerta no WhatsApp (POST /api/cron/saude, n8n).
 *   numeros     → cada servidor WAHA (waha_url + waha_urls): conectado?, nº, grupos fixos, envios hoje,
 *                 erros e rate-overlimit. Luz (últimas 6h): vermelho = desconectado;
 *                 amarelo = conectado mas com rate-overlimit ou >5% de erro; verde = ok.
 *   plataformas → Amazon/Shopee/ML: última oferta NOVA que os coletores trouxeram + último sync de vendas.
 *                 Luz: verde = coletou nas últimas 3h (dentro da janela 8h–20h); amarelo = até 12h; vermelho = mais.
 *   disparo     → último envio com sucesso de qualquer campanha do perfil. Vermelho = mais de 1h sem envio
 *                 dentro da janela (8h30–20h) com campanha ativa.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { intervaloFimDeSemana, tetoDoDia } from "@/lib/fim-de-semana";
import { comPlantao, emPausaPlantao, plantaoHoje } from "@/lib/plantao";
const PERFIL_GEEK_SAUDE = "f3887ae2-7b2c-462b-8984-e1e6618a0ba6";
import { amazonCurtoStatus } from "@/lib/encurtar";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
export type Luz = "verde" | "amarelo" | "vermelho";

const WAHA_KEY = process.env.WAHA_OFERTAS_API_KEY || process.env.WAHA_API_KEY || "";
const BRT_MS = 3 * 3600_000;
const tag = (url: string) => `waha:${new URL(url).host.split(".")[0]}`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function saudePerfil(db: SupabaseClient<any> | Any, id: string) {
  const { data: perfil } = await db.from("perfis").select("id, waha_url, waha_session, waha_urls").eq("id", id).maybeSingle();
  if (!perfil) return null;

  const agora = Date.now();
  const desde24 = new Date(agora - 86400_000).toISOString();
  const desde6 = new Date(agora - 6 * 3600_000).toISOString(); // luz olha as últimas 6h (o que está acontecendo agora)
  const hojeBrt = new Date(agora - BRT_MS).toISOString().slice(0, 10);
  const inicioHoje = new Date(Date.parse(`${hojeBrt}T00:00:00Z`) + BRT_MS).toISOString();

  // ── Números (WAHA) ──────────────────────────────────────────────────────
  const urls: string[] = perfil.waha_url ? [perfil.waha_url, ...((perfil.waha_urls ?? []) as string[]).filter((u: string) => u !== perfil.waha_url)] : [];
  const { data: camps } = await db.from("campaigns").select("id").eq("perfil_id", id);
  const campIds = ((camps ?? []) as Any[]).map((c) => c.id);
  const { data: grupos } = campIds.length
    ? await db.from("campaign_groups").select("waha_url").in("campaign_id", campIds).eq("is_enabled", true)
    : { data: [] };

  // saídas de hoje nos grupos fixos de cada número (retrato de hora em hora → grupos_diario)
  const { data: gcs } = campIds.length
    ? await db.from("campaign_groups").select("group_jid, waha_url").in("campaign_id", campIds).eq("is_enabled", true)
    : { data: [] };
  const { data: hojeGr } = await db.from("grupos_diario").select("group_jid, membros, sairam").eq("dia", hojeBrt);
  const grHoje = new Map(((hojeGr ?? []) as Any[]).map((g) => [g.group_jid, g]));
  const saidasDe = (url: string) => {
    let membros = 0, sairam = 0;
    for (const g of (gcs ?? []) as Any[]) {
      if (g.waha_url !== url) continue;
      const h = grHoje.get(g.group_jid);
      if (h) { membros += h.membros ?? 0; sairam += h.sairam ?? 0; }
    }
    return { membros, sairam };
  };

  const numeros = await Promise.all(urls.map(async (url, i) => {
    let status = "FORA DO AR", numero = "", nome = "";
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let capping: any = null, timelock: any = null;
    try {
      const r = await fetch(`${url}/api/sessions/${perfil.waha_session || "default"}`, { headers: { "X-Api-Key": WAHA_KEY }, cache: "no-store", signal: AbortSignal.timeout(6000) });
      if (r.ok) { const s = await r.json(); status = s.status; numero = String(s.me?.id ?? "").split("@")[0]; nome = s.me?.pushName ?? ""; capping = s.me?.messageCapping ?? null; timelock = s.me?.reachoutTimelock ?? null; }
    } catch { /* fora do ar */ }
    const t = tag(url);
    const conta = async (q: Any) => (await q).count ?? 0;
    const base = () => db.from("publication_log").select("id", { count: "exact", head: true }).eq("phone_used", t);
    const [enviosHoje, erros24, ok6, erros6, rate6, rate24, ok24] = await Promise.all([
      conta(base().eq("status", "success").gte("sent_at", inicioHoje)),
      conta(base().eq("status", "error").gte("sent_at", desde24)),
      conta(base().eq("status", "success").gte("sent_at", desde6)),
      conta(base().eq("status", "error").gte("sent_at", desde6)),
      conta(base().eq("status", "error").ilike("error_message", "%rate-overlimit%").gte("sent_at", desde6)),
      conta(base().eq("status", "error").ilike("error_message", "%rate-overlimit%").gte("sent_at", desde24)),
      conta(base().eq("status", "success").gte("sent_at", desde24)),
    ]);
    const { data: ult } = await db.from("publication_log").select("sent_at").eq("phone_used", t).eq("status", "success").order("sent_at", { ascending: false }).limit(1).maybeSingle();
    const { data: ultRate } = rate24 ? await db.from("publication_log").select("sent_at").eq("phone_used", t).eq("status", "error").ilike("error_message", "%rate-overlimit%").order("sent_at", { ascending: false }).limit(1).maybeSingle() : { data: null };
    const taxaErro = ok6 + erros6 ? erros6 / (ok6 + erros6) : 0;
    let luz: Luz = "verde", motivo = "Conectado, sem alerta nas últimas 6h";
    if (status !== "WORKING") { luz = "vermelho"; motivo = status === "FORA DO AR" ? "Servidor fora do ar" : `Sessão ${status.toLowerCase()} — precisa reconectar`; }
    else if (rate6 > 0) { luz = "amarelo"; motivo = `WhatsApp limitou envio (rate-overlimit) ${rate6}x nas últimas 6h`; }
    else if (erros6 >= 5 && taxaErro > 0.05) { luz = "amarelo"; motivo = `${Math.round(taxaErro * 100)}% de erro nos envios nas últimas 6h`; }
    return {
      url, tag: t, ordem: i + 1, numero, nome, status, luz, motivo,
      grupos: ((grupos ?? []) as Any[]).filter((g) => g.waha_url === url).length,
      envios_hoje: enviosHoje, erros_24h: erros24, rate_24h: rate24, ultimo_rate: ultRate?.sent_at ?? null, ultimo_envio: ult?.sent_at ?? null,
      ...scoreNumero({ status, capping, timelock, rate24, ok24, erros24, ...saidasDe(url) }),
    };
  }));

  // ── Plataformas ─────────────────────────────────────────────────────────
  const hBrt = new Date(agora - BRT_MS).getUTCHours();
  // fora da janela os coletores param: mede a partir das 20h (ou 8h de amanhã)
  // de manhã (até 11h) desconta a noite inteira parada (20h→8h), senão o alerta acusa coletor parado às 8h
  const folgaH = hBrt < 8 ? hBrt + 4 : hBrt < 11 ? 12 : hBrt >= 20 ? hBrt - 20 : 0;
  const sync: Record<string, string | null> = {};
  for (const src of ["ml", "amazon"]) {
    const { data: v } = await db.from("affiliate_sales").select("synced_at").eq("source", src).order("synced_at", { ascending: false }).limit(1).maybeSingle();
    sync[src] = v?.synced_at ?? null;
  }
  const ultSync = (src: string) => sync[src] ?? null;
  const NOMES: Record<string, string> = { amazon: "Amazon", shopee: "Shopee", ml: "Mercado Livre" };
  const plataformas = await Promise.all(["amazon", "shopee", "ml"].map(async (p) => {
    const { data: ult } = await db.from("offers").select("created_at").eq("perfil_id", id).eq("platform", p).eq("source", "auto").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const { count: n24 } = await db.from("offers").select("id", { count: "exact", head: true }).eq("perfil_id", id).eq("platform", p).eq("source", "auto").gte("created_at", desde24);
    const horas = ult?.created_at ? (agora - Date.parse(ult.created_at)) / 3600_000 - folgaH : Infinity;
    const luz: Luz = horas <= 3 ? "verde" : horas <= 12 ? "amarelo" : "vermelho";
    const motivo = !ult ? "Coletor nunca trouxe oferta" : luz === "verde" ? "Coletor trazendo ofertas normalmente" : `Coletor sem oferta nova há ${Math.round(horas + folgaH)}h`;
    return {
      plataforma: p, nome: NOMES[p], luz, motivo, ultima_coleta: ult?.created_at ?? null, coletadas_24h: n24 ?? 0,
      vendas: p === "shopee" ? "ao vivo (API)" : ultSync(p),
    };
  }));


  // ── Disparo POR CAMPANHA (20/Out: o agregado escondia a Maternas parada enquanto Fraldas/Cupons postavam) ──
  //   geral (Maternas): sem post há mais de max(2×intervalo, 30)+10 min dentro da janela → vermelho;
  //                     começo do dia: nada até 25 min depois de abrir a janela → vermelho.
  //   categoria (fraldas/cupons/enxoval): pode faltar oferta de verdade → só vermelho se tem item na fila
  //                     esperando há mais que intervalo+30 min (o disparo é que travou).
  //   qualquer uma: item preso em "enviando" há mais de 25 min → vermelho.
  const { data: campsAtivas } = await db.from("campaigns")
    .select("id, name, categoria, timer_minutes, auto_daily_cap, auto_window_start, auto_window_end")
    .eq("perfil_id", id).eq("is_active", true);
  const minBrt = hBrt * 60 + new Date(agora - BRT_MS).getUTCMinutes();
  const inicioDiaUtc = Date.parse(`${hojeBrt}T00:00:00Z`) + BRT_MS;
  const campanhas = await Promise.all(((campsAtivas ?? []) as Any[]).map((c0) => comPlantao({ ...c0, perfil_id: id, auto_daily_cap: c0.auto_daily_cap != null ? tetoDoDia(c0) : null })).map(async (c) => {
    const ini = (c.auto_window_start ?? 8) * 60, fim = (c.auto_window_end ?? 20) * 60;
    const naJanela = minBrt >= ini && minBrt < fim && !emPausaPlantao(Math.floor(minBrt / 60), id);
    const [{ data: ult }, { data: fila }, { count: hoje }] = await Promise.all([
      db.from("publication_log").select("sent_at").eq("campaign_id", c.id).eq("status", "success").order("sent_at", { ascending: false }).limit(1).maybeSingle(),
      db.from("publication_queue").select("id, status, created_at, scheduled_at").contains("campaign_ids", [c.id]).or(`status.eq.publishing,scheduled_at.is.null,scheduled_at.lte.${new Date(agora).toISOString()}`).in("status", ["pending", "publishing"]).order("created_at", { ascending: true }).limit(20),
      db.from("publication_queue").select("id", { count: "exact", head: true }).contains("campaign_ids", [c.id]).eq("status", "published").is("created_by", null).gte("published_at", inicioHoje),
    ]);
    const timer = Math.max(c.timer_minutes ?? 15, intervaloFimDeSemana(c) ?? 0);
    const ultMs = ult?.sent_at ? Date.parse(ult.sent_at) : 0;
    const aberturaMs = inicioDiaUtc + ini * 60_000;
    // plantão: depois da pausa da madrugada conta a partir da reabertura (6h), não do último post da virada
    const pausa = plantaoHoje()?.pausa;
    const reaberturaMs = pausa && id !== PERFIL_GEEK_SAUDE && minBrt >= pausa[1] * 60 ? inicioDiaUtc + pausa[1] * 3600_000 : 0;
    const refMs = Math.max(ultMs, aberturaMs, reaberturaMs);
    const semPostMin = (agora - refMs) / 60000;
    const itens = (fila ?? []) as Any[];
    // "enviando" travado = o ÚLTIMO envio desse post foi há mais de 25 min (20/Out: antes media desde que
    // entrou na fila → fraldas, que espera 30 min na fila, parecia travada no instante em que começava a sair).
    // Sem nenhum envio ainda: só conta como travado se já esperou o intervalo inteiro + 25 min.
    const presoMin = await Promise.all(itens.filter((i) => i.status === "publishing").map(async (i) => {
      const { data: u } = await db.from("publication_log").select("sent_at").eq("queue_id", i.id).order("sent_at", { ascending: false }).limit(1).maybeSingle();
      return u?.sent_at ? (agora - Date.parse(u.sent_at)) / 60000 : (agora - Date.parse(i.created_at)) / 60000 - timer;
    }));
    const esperandoMin = itens.filter((i) => i.status === "pending").map((i) => (agora - Math.max(Date.parse(i.created_at), i.scheduled_at ? Date.parse(i.scheduled_at) : 0)) / 60000) // 10/12: agendado pra depois não é fila travada (aviso do 12.12 gerou alarme falso);
    const tetoOk = (hoje ?? 0) >= (c.auto_daily_cap != null ? c.auto_daily_cap : 9999);
    const geral = (c.categoria ?? "geral") === "geral";
    let luz: Luz = "verde", motivo = "Postando normalmente";
    if (!naJanela) motivo = `Fora do horário (${ini / 60}h–${fim / 60}h)`;
    else if (tetoOk) motivo = "Teto do dia atingido";
    else if (presoMin.some((m) => m > 25)) { luz = "vermelho"; motivo = "Post travado em 'enviando'"; }
    else if (geral && semPostMin > (ultMs < aberturaMs ? 25 : Math.max(timer * 2, 30) + 10)) { luz = "vermelho"; motivo = `Nenhum post há ${Math.round(semPostMin)} min`; }
    else if (!geral && esperandoMin.some((m) => m > timer + 30) && semPostMin > timer + 30) { luz = "vermelho"; motivo = `Oferta esperando na fila há ${Math.round(Math.max(...esperandoMin))} min sem sair`; }
    else if (!geral && !itens.length && semPostMin > timer * 3) motivo = "Sem oferta nova dessa categoria agora";
    return { id: c.id, nome: c.name, categoria: c.categoria ?? "geral", luz, motivo, ultimo_envio: ult?.sent_at ?? null, posts_hoje: hoje ?? 0 };
  }));
  const pior = campanhas.find((c) => c.luz === "vermelho");
  const disparo = {
    luz: (pior ? "vermelho" : "verde") as Luz,
    ultimo_envio: campanhas.map((c) => c.ultimo_envio).filter(Boolean).sort().pop() ?? null,
    motivo: pior ? `${pior.nome}: ${pior.motivo}` : campanhas.length ? "Disparos saindo normalmente" : "Nenhuma campanha ativa",
  };

  // Links (23/Out): post saindo com link DIRETO da loja = encurtador recusando o cadastro (22/Out o worker perdeu
  // a senha WORKER_SECRET e o dia inteiro saiu sem contar clique nem marcar campanha). Olha os 5 últimos posts.
  const { data: pf } = await db.from("perfis").select("short_domain").eq("id", id).maybeSingle();
  const dominio = (pf?.short_domain as string | null) ?? null;
  let links: { luz: Luz; motivo: string; diretos: number; vistos: number } = { luz: "verde", motivo: "Sem domínio curto", diretos: 0, vistos: 0 };
  const idsCamp = ((campsAtivas ?? []) as Any[]).map((c) => c.id);
  // 04/Nov: post sai com link DIRETO da loja de propósito (Bruno, volta ao formato do manual) → checagem desligada.
  const LINK_DIRETO_DE_PROPOSITO = true;
  // Única coisa que pode falhar: o amzn.to da Amazon (login da Amazon no servidor caiu → post sai com link longo).
  if (LINK_DIRETO_DE_PROPOSITO) {
    // 19/Nov: amzn.to vem da extensão no Chrome do Bruno. Vermelho só quando ela para de responder (pedido de link
    // esperando 30+ min), não a cada recusa da cópia do cookie no servidor (dava liga-desliga no zap).
    void amazonCurtoStatus;
    const { count: parados } = await db.from("amazon_links").select("asin", { count: "exact", head: true })
      .neq("status", "ok").lt("tentativas", 6).lt("pedido_em", new Date(agora - 30 * 60e3).toISOString());
    links = (parados ?? 0) > 0
      ? { luz: "vermelho", motivo: `Extensão do Chrome não está gerando o amzn.to da Amazon há 30+ min (${parados} link(s) esperando; Chrome fechado ou deslogado da Amazon?). Posts saem com link longo.`, diretos: 0, vistos: 0 }
      : { luz: "verde", motivo: "Link direto da loja; Amazon com amzn.to pela extensão", diretos: 0, vistos: 0 };
  }
  else if (dominio && idsCamp.length) {
    const { data: ultPosts } = await db.from("publication_queue").select("offer:offers(affiliate_url)")
      .overlaps("campaign_ids", idsCamp).eq("status", "published").gte("published_at", new Date(agora - 3 * 3600_000).toISOString())
      .order("published_at", { ascending: false }).limit(5);
    const vistos = (ultPosts ?? []) as Any[];
    const diretos = vistos.filter((x) => !String(x.offer?.affiliate_url ?? "").includes(`${dominio}/l/`)).length;
    links = { diretos, vistos: vistos.length,
      luz: vistos.length >= 3 && diretos >= 3 ? "vermelho" : "verde",
      motivo: vistos.length >= 3 && diretos >= 3 ? `${diretos} dos últimos ${vistos.length} posts saíram sem o link curto (encurtador recusando)` : "Links saindo pelo encurtador" };
  }

  return { numeros, plataformas, disparo, campanhas, links };
}

/**
 * Score do número (0–100, 22/Out). Não existe nota oficial do WhatsApp pra número não oficial; isto junta os sinais
 * que temos: desconectado = 0; restrição/limite informados pelo WhatsApp (−40/−30); rate-overlimit em 24h (−10 cada,
 * até −30); taxa de erro 24h (até −20); saída de gente dos grupos dele hoje acima de 5 por mil membros (até −30).
 * ≥80 bom · 60–79 atenção · <60 ruim.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function scoreNumero(x: { status: string; capping: any; timelock: any; rate24: number; ok24: number; erros24: number; membros: number; sairam: number }) {
  const motivos: string[] = [];
  if (x.status !== "WORKING") return { score: 0, score_motivos: ["desconectado"], saidas_por_mil: null as number | null };
  let sc = 100;
  if (x.timelock) { sc -= 40; motivos.push("restrição do WhatsApp"); }
  if (x.capping && x.capping.cappingStatus && x.capping.cappingStatus !== "NONE") { sc -= 30; motivos.push("limite de conversas novas"); }
  if (x.rate24 > 0) { sc -= Math.min(30, x.rate24 * 10); motivos.push(`${x.rate24} limite(s) de envio em 24h`); }
  const tot = x.ok24 + x.erros24;
  const taxa = tot ? x.erros24 / tot : 0;
  if (taxa > 0.005) { const p = Math.min(20, Math.round(taxa * 400)); sc -= p; motivos.push(`${(taxa * 100).toFixed(1).replace(".", ",")}% de erro`); }
  const porMil = x.membros ? (x.sairam / x.membros) * 1000 : null;
  if (porMil != null && porMil > 5) { const p = Math.min(30, Math.round((porMil - 5) * 2)); sc -= p; motivos.push(`${porMil.toFixed(1).replace(".", ",")} saídas por mil hoje`); }
  return { score: Math.max(0, Math.round(sc)), score_motivos: motivos, saidas_por_mil: porMil != null ? Math.round(porMil * 10) / 10 : null };
}
