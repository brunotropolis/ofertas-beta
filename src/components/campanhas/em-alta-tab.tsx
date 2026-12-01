"use client";

import { useEffect, useMemo, useState } from "react";
import { Flame, Loader2, TrendingUp, ExternalLink, Send, Check, ChevronDown, ChevronUp, Search } from "lucide-react";
import { cn } from "@/lib/utils";

// Aba "Em alta" da campanha (01/12): o que as pessoas estão buscando e comprando no segmento do perfil, com a oferta
// pronta (link de afiliado). Só sugere: o Bruno escolhe o que vai pra fila. Dados em public.em_alta (1x por dia).
type Item = {
  id: string; fonte: "ml" | "amazon" | "shopee" | "google"; lista: string; tipo: "termo" | "produto"; posicao: number | null; termo: string | null;
  titulo: string | null; plataforma: string | null; afiliado_url: string | null; url: string | null; imagem: string | null; preco: number | null;
  preco_de: number | null; variacao: string | null; vendidos: number | null; nota: number | null; subindo_google: boolean; score: number;
  extra: Record<string, unknown> | null; na_fila_em: string | null; fora: string | null;
};
type Status = { fonte: string; ok: boolean; itens: number; erro: string | null; rodou_em: string };

const FONTE: Record<string, { nome: string; cor: string }> = {
  google: { nome: "Google", cor: "bg-sky-500/15 text-sky-300 border-sky-500/30" },
  ml: { nome: "Mercado Livre", cor: "bg-yellow-500/15 text-yellow-200 border-yellow-500/30" },
  amazon: { nome: "Amazon", cor: "bg-orange-500/15 text-orange-200 border-orange-500/30" },
  shopee: { nome: "Shopee", cor: "bg-red-500/15 text-red-300 border-red-500/30" },
};
const LISTA: Record<string, string> = { mais_vendidos: "mais vendido", em_alta: "novidade em alta", tendencia: "tendência de busca", subindo: "subindo (30 dias)", agora: "em alta agora (7 dias)" };
const LOJA: Record<string, string> = { amazon: "Amazon", shopee: "Shopee", ml: "Mercado Livre" };
const brl = (v: number | null) => (v == null ? "" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const quando = (s: string) => new Date(s).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

const FILTROS = [
  { id: "destaque", label: "Subindo no Google" },
  { id: "produtos", label: "Produtos" },
  { id: "termos", label: "Buscas" },
  { id: "tudo", label: "Tudo" },
] as const;

export default function EmAltaTab({ perfilSlug, campaignId }: { perfilSlug: string; campaignId: string }) {
  const [dados, setDados] = useState<{ dia: string | null; itens: Item[]; status: Status[] } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberta, setAberta] = useState(true);
  const [filtro, setFiltro] = useState<(typeof FILTROS)[number]["id"]>("destaque");
  const [fontes, setFontes] = useState<string[]>([]);
  const [verFora, setVerFora] = useState(false);
  const [busca, setBusca] = useState("");
  const [enviando, setEnviando] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [limite, setLimite] = useState(24);

  useEffect(() => {
    (async () => {
      const r = await fetch(`/api/em-alta?perfil=${encodeURIComponent(perfilSlug)}`, { cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErro(j.error || "Não consegui carregar"); return; }
      setDados(j);
      // abre no destaque quando tem; senão em Tudo
      if (!(j.itens ?? []).some((i: Item) => i.subindo_google && !i.fora)) setFiltro("tudo");
    })();
  }, [perfilSlug]);

  const itens = useMemo(() => {
    let l = dados?.itens ?? [];
    if (!verFora) l = l.filter((i) => !i.fora);
    if (fontes.length) l = l.filter((i) => fontes.includes(i.fonte));
    if (busca.trim()) { const b = busca.toLowerCase(); l = l.filter((i) => `${i.termo ?? ""} ${i.titulo ?? ""}`.toLowerCase().includes(b)); }
    if (filtro === "destaque") l = l.filter((i) => i.subindo_google);
    if (filtro === "produtos") l = l.filter((i) => i.tipo === "produto");
    if (filtro === "termos") l = l.filter((i) => i.tipo === "termo");
    return l;
  }, [dados, filtro, fontes, verFora, busca]);

  const conta = useMemo(() => {
    const base = (dados?.itens ?? []).filter((i) => verFora || !i.fora);
    return { destaque: base.filter((i) => i.subindo_google).length, produtos: base.filter((i) => i.tipo === "produto").length, termos: base.filter((i) => i.tipo === "termo").length, tudo: base.length };
  }, [dados, verFora]);

  async function mandar(i: Item) {
    setEnviando(i.id); setMsg(null);
    const r = await fetch("/api/em-alta/fila", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: i.id, campaign_id: campaignId }) });
    const j = await r.json().catch(() => ({}));
    setEnviando(null);
    if (!r.ok) { setMsg(j.error || "Não consegui mandar pra fila"); return; }
    setDados((d) => d && { ...d, itens: d.itens.map((x) => (x.id === i.id ? { ...x, na_fila_em: new Date().toISOString() } : x)) });
    setMsg(`"${(i.titulo || i.termo || "").slice(0, 60)}" entrou na fila desta campanha.`);
  }

  const statusPorFonte = (f: string) => (dados?.status ?? []).filter((s) => s.fonte === f || s.fonte.startsWith(f + ":"));

  return (
    <section className="glass rounded-2xl p-5 mb-8 flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white"><Flame className="w-4 h-4 text-orange-400" strokeWidth={1.75} />Em alta</h3>
          <p className="text-xs text-zinc-500 mt-1 max-w-2xl">O que as pessoas estão buscando e comprando neste segmento, com a oferta pronta. Atualiza 1x por dia. Nada é postado sozinho: escolha e mande pra fila.</p>
        </div>
        <button onClick={() => setAberta(!aberta)} className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg border border-zinc-700 text-zinc-300 hover:text-white">
          {aberta ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}{aberta ? "Recolher" : "Abrir"}
        </button>
      </div>

      {aberta && (<>
        {erro && <p className="text-sm text-red-300">{erro}</p>}
        {!dados && !erro && <p className="text-sm text-zinc-400 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Carregando…</p>}
        {dados && (<>
          {/* luz de cada fonte */}
          <div className="flex flex-wrap gap-2">
            {["google", "ml", "amazon", "shopee"].map((f) => {
              const st = statusPorFonte(f);
              const ok = st.length > 0 && st.some((s) => s.ok && s.itens > 0);
              const ativo = fontes.includes(f);
              const dica = st.length ? st.map((s) => `${s.fonte}: ${s.itens} itens, ${quando(s.rodou_em)}${s.erro ? " · " + s.erro : ""}`).join("\n") : "ainda não coletou";
              return (
                <button key={f} title={dica} onClick={() => setFontes(ativo ? fontes.filter((x) => x !== f) : [...fontes, f])}
                  className={cn("text-xs px-2.5 py-1 rounded-full border inline-flex items-center gap-1.5 transition-all", FONTE[f].cor, ativo && "ring-1 ring-white/50", fontes.length && !ativo && "opacity-50")}>
                  <span className={cn("w-1.5 h-1.5 rounded-full", ok ? "bg-emerald-400" : "bg-zinc-500")} />{FONTE[f].nome}
                  <span className="opacity-70">{(dados.itens ?? []).filter((i) => i.fonte === f && (verFora || !i.fora)).length}</span>
                </button>
              );
            })}
            {dados.dia && <span className="text-[11px] text-zinc-500 self-center">dados de {dados.dia.split("-").reverse().join("/")}</span>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1 bg-zinc-900/50 border border-zinc-800/70 rounded-full p-1">
              {FILTROS.map((f) => (
                <button key={f.id} onClick={() => { setFiltro(f.id); setLimite(24); }}
                  className={cn("px-3 py-1 rounded-full text-xs font-medium transition-all", filtro === f.id ? "bg-gradient-to-r from-orange-500 to-orange-600 text-white" : "text-zinc-400 hover:text-white")}>
                  {f.label} <span className="opacity-70">{conta[f.id]}</span>
                </button>
              ))}
            </div>
            <label className="flex items-center gap-1.5 bg-zinc-900/60 border border-zinc-800 rounded-full px-3 py-1">
              <Search className="w-3.5 h-3.5 text-zinc-500" />
              <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="procurar" className="bg-transparent text-xs text-zinc-100 outline-none w-28" />
            </label>
            <label className="text-xs text-zinc-400 flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={verFora} onChange={(e) => setVerFora(e.target.checked)} />mostrar fora do perfil
            </label>
          </div>

          {msg && <p className="text-sm text-zinc-200 bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2">{msg}</p>}

          {!dados.dia && <p className="text-sm text-zinc-400 bg-zinc-900/40 border border-dashed border-zinc-700 rounded-xl p-4">Ainda não tem coleta deste segmento. A primeira rodada sai no próximo horário do coletor.</p>}
          {dados.dia && !itens.length && <p className="text-sm text-zinc-400">Nada com esse filtro hoje.</p>}

          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
            {itens.slice(0, limite).map((i) => {
              const temOferta = !!(i.afiliado_url && i.url && i.plataforma && LOJA[i.plataforma]);
              const prodNaLoja = (i.extra?.produto_na_loja as { fonte: string; titulo: string } | null) ?? null;
              const termoG = (i.extra?.termo_google as string | null) ?? null;
              return (
                <div key={i.id} className={cn("rounded-xl border bg-zinc-950/40 p-3 flex gap-3", i.subindo_google ? "border-sky-500/40" : "border-zinc-800")}>
                  <div className="w-20 h-20 shrink-0 rounded-lg bg-white/95 overflow-hidden flex items-center justify-center">
                    {i.imagem ? <img src={i.imagem} alt="" className="max-w-full max-h-full object-contain" loading="lazy" /> : <TrendingUp className="w-7 h-7 text-zinc-400" />}
                  </div>
                  <div className="min-w-0 flex-1 flex flex-col gap-1">
                    <div className="flex flex-wrap gap-1">
                      <span className={cn("text-[10px] px-1.5 py-0.5 rounded border", FONTE[i.fonte].cor)}>{FONTE[i.fonte].nome}{i.posicao ? ` #${i.posicao}` : ""}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800/80 text-zinc-300">{LISTA[i.lista] ?? i.lista}</span>
                      {i.variacao && i.variacao !== "Novidade" && <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">{i.variacao.replace("Mais ", "+").replace("Aumento repentino", "explodiu")}</span>}
                      {i.subindo_google && <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200 inline-flex items-center gap-0.5"><TrendingUp className="w-3 h-3" />subindo no Google</span>}
                    </div>
                    {i.tipo === "termo" && <p className="text-sm font-semibold text-white">“{i.termo}”</p>}
                    {i.titulo && <p className={cn("text-xs leading-snug line-clamp-2", i.tipo === "termo" ? "text-zinc-400" : "text-zinc-100")}>{i.tipo === "termo" ? "Oferta: " : ""}{i.titulo}</p>}
                    {termoG && i.tipo === "produto" && <p className="text-[11px] text-sky-300/90">buscado: “{termoG}”</p>}
                    {prodNaLoja && i.tipo === "termo" && <p className="text-[11px] text-zinc-500 line-clamp-1">também nos mais vendidos ({FONTE[prodNaLoja.fonte]?.nome})</p>}
                    {i.fora && <p className="text-[11px] text-amber-300/90">fora do perfil: {i.fora}</p>}
                    <div className="flex items-center gap-2 mt-auto pt-1 flex-wrap">
                      {i.preco != null && <span className="text-sm font-semibold text-white">{brl(i.preco)}</span>}
                      {i.preco_de != null && i.preco != null && i.preco_de > i.preco && <span className="text-[11px] text-zinc-500 line-through">{brl(i.preco_de)}</span>}
                      {i.plataforma && LOJA[i.plataforma] && <span className="text-[10px] text-zinc-400">{LOJA[i.plataforma]}</span>}
                      {i.vendidos ? <span className="text-[10px] text-zinc-500">{i.vendidos.toLocaleString("pt-BR")} vendidos</span> : null}
                      <span className="flex-1" />
                      {temOferta && <a href={i.afiliado_url!} target="_blank" rel="noreferrer" className="text-zinc-400 hover:text-white" title="Abrir a oferta"><ExternalLink className="w-4 h-4" /></a>}
                      {i.tipo === "termo" && !temOferta && <span className="text-[11px] text-zinc-500">sem oferta pronta</span>}
                      {temOferta && (i.na_fila_em
                        ? <span className="text-[11px] text-emerald-300 inline-flex items-center gap-1"><Check className="w-3.5 h-3.5" />na fila</span>
                        : <button onClick={() => mandar(i)} disabled={enviando === i.id} className="inline-flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg bg-orange-500/90 hover:bg-orange-500 text-white disabled:opacity-50">
                            {enviando === i.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}Mandar pra fila
                          </button>)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {itens.length > limite && <button onClick={() => setLimite(limite + 24)} className="text-xs text-orange-300 hover:text-orange-200 self-center">ver mais ({itens.length - limite})</button>}
        </>)}
      </>)}
    </section>
  );
}
