"use client";

import { useEffect, useState } from "react";
import { Loader2, Users } from "lucide-react";
import { cn } from "@/lib/utils";

// 30/11 · Aba Grupos: cliques do encurtador lnks.app.br por grupo/loja/produto, venda Shopee por grupo
// e o teste das duas metades (lnks x link direto da loja).
interface Linha { grupo: string; nome: string; cliques: number; porLoja: Record<string, number>; vendasShopee: number; comissaoShopee: number; conversaoShopee: number | null }
interface Soma { cliques?: number; vendas: number; comissao: number }
interface Dados {
  dias: number; totalCliques: number; porLoja: Record<string, number>; porHora: number[];
  ranking: Linha[];
  produtos: { slug: string; cliques: number; loja: string | null; titulo: string | null; imagem: string | null; preco: number | null }[];
  metades: { ml: { lnks: Soma; direto: Soma }; amazon: { lnks: Soma; direto: Soma; aviso: string }; shopee: { lnks: Soma; direto: Soma } };
}
const LOJA: Record<string, string> = { amz: "Amazon", melii: "Merc. Livre", shope: "Shopee", natur: "Natura/Avon", magal: "Magalu" };
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (v: number | null) => (v == null ? "-" : `${(v * 100).toFixed(1)}%`);

function Card({ titulo, valor, sub }: { titulo: string; valor: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-gradient-to-br from-zinc-900 to-zinc-950 p-4">
      <p className="text-xs text-zinc-400">{titulo}</p>
      <p className="mt-1 text-2xl font-semibold text-zinc-100 tabular-nums">{valor}</p>
      {sub && <p className="mt-1 text-xs text-zinc-500">{sub}</p>}
    </div>
  );
}

export default function GruposClient() {
  const [dias, setDias] = useState(7);
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    setErro(null);
    fetch(`/api/grupos?dias=${dias}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `erro ${r.status}`);
        setD(j);
      })
      .catch((e) => setErro(String(e.message || e)))
      .finally(() => setLoading(false));
  }, [dias]);

  const maxHora = d ? Math.max(1, ...d.porHora) : 1;
  const linhaMetade = (nome: string, m: { lnks: Soma; direto: Soma }, aviso?: string) => (
    <tr key={nome} className="border-t border-zinc-800">
      <td className="py-2 pr-3 text-zinc-300">
        {nome}
        {aviso && <span className="block text-[11px] text-amber-300/80">{aviso}</span>}
      </td>
      <td className="py-2 pr-3 tabular-nums">{m.lnks.vendas} · {brl(m.lnks.comissao)}</td>
      <td className="py-2 pr-3 tabular-nums">{m.direto.vendas} · {brl(m.direto.comissao)}</td>
    </tr>
  );

  return (
    <div className="space-y-6 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Users className="h-5 w-5 text-orange-400" />
          <h1 className="text-xl font-semibold text-zinc-100">Grupos</h1>
        </div>
        <div className="flex gap-1">
          {[1, 7, 14, 30].map((n) => (
            <button
              key={n}
              onClick={() => setDias(n)}
              className={cn("rounded-lg px-3 py-1.5 text-sm", dias === n ? "bg-orange-500 text-white" : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700")}
            >
              {n === 1 ? "24h" : `${n} dias`}
            </button>
          ))}
        </div>
      </div>
      <p className="text-sm text-zinc-400">
        Cliques dos links <b>lnks.app.br</b> (metade dos grupos, desde 30/11; a outra metade segue com o link direto da loja e não tem clique por grupo).
        Venda por grupo só na Shopee; Mercado Livre e Amazon comparam as duas metades pela etiqueta.
      </p>

      {loading && (
        <div className="flex items-center gap-2 text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" /> carregando…
        </div>
      )}
      {erro && <p className="text-red-400">{erro}</p>}

      {d && !loading && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card titulo="Cliques (lnks)" valor={d.totalCliques.toLocaleString("pt-BR")} sub={`${d.ranking.length} grupos com clique`} />
            {(["amz", "melii", "shope"] as const).map((l) => (
              <Card key={l} titulo={`Cliques ${LOJA[l]}`} valor={(d.porLoja[l] ?? 0).toLocaleString("pt-BR")} />
            ))}
          </div>

          <section className="rounded-xl border border-zinc-800 p-4">
            <h2 className="mb-2 font-medium text-zinc-200">Teste das metades: vendas · comissão</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-zinc-500">
                  <th className="pb-1">Loja</th>
                  <th className="pb-1">Metade lnks</th>
                  <th className="pb-1">Metade link direto</th>
                </tr>
              </thead>
              <tbody>
                {linhaMetade("Shopee", d.metades.shopee)}
                {linhaMetade("Mercado Livre", d.metades.ml)}
                {linhaMetade("Amazon", d.metades.amazon, d.metades.amazon.lnks.vendas === 0 ? d.metades.amazon.aviso : undefined)}
              </tbody>
            </table>
          </section>

          <section className="rounded-xl border border-zinc-800 p-4">
            <h2 className="mb-2 font-medium text-zinc-200">Ranking dos grupos</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="text-left text-xs text-zinc-500">
                    <th className="pb-1">Grupo</th>
                    <th className="pb-1">Cliques</th>
                    <th className="pb-1">Amazon</th>
                    <th className="pb-1">ML</th>
                    <th className="pb-1">Shopee</th>
                    <th className="pb-1">Vendas Shopee</th>
                    <th className="pb-1">Comissão Shopee</th>
                    <th className="pb-1">Conversão Shopee</th>
                  </tr>
                </thead>
                <tbody>
                  {d.ranking.slice(0, 100).map((l) => (
                    <tr key={l.grupo} className="border-t border-zinc-800 text-zinc-300">
                      <td className="py-1.5 pr-3">{l.nome}</td>
                      <td className="py-1.5 pr-3 tabular-nums font-medium text-zinc-100">{l.cliques}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{l.porLoja.amz ?? 0}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{l.porLoja.melii ?? 0}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{l.porLoja.shope ?? 0}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{l.vendasShopee}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{brl(l.comissaoShopee)}</td>
                      <td className="py-1.5 pr-3 tabular-nums">{pct(l.conversaoShopee)}</td>
                    </tr>
                  ))}
                  {!d.ranking.length && (
                    <tr>
                      <td colSpan={8} className="py-3 text-zinc-500">Nenhum clique ainda no período.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid gap-4 md:grid-cols-2">
            <section className="rounded-xl border border-zinc-800 p-4">
              <h2 className="mb-2 font-medium text-zinc-200">Produtos mais clicados</h2>
              <ul className="space-y-2">
                {d.produtos.map((p) => (
                  <li key={p.slug} className="flex items-center gap-3 text-sm">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {p.imagem ? <img src={p.imagem} alt="" className="h-10 w-10 rounded object-cover" /> : <div className="h-10 w-10 rounded bg-zinc-800" />}
                    <span className="flex-1 truncate text-zinc-300">{p.titulo ?? p.slug}</span>
                    <span className="tabular-nums text-zinc-100">{p.cliques}</span>
                  </li>
                ))}
                {!d.produtos.length && <li className="text-sm text-zinc-500">Nenhum clique ainda.</li>}
              </ul>
            </section>
            <section className="rounded-xl border border-zinc-800 p-4">
              <h2 className="mb-2 font-medium text-zinc-200">Cliques por hora</h2>
              <div className="flex h-32 items-end gap-1">
                {d.porHora.map((n, h) => (
                  <div key={h} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
                    <div className="w-full rounded-t bg-orange-500/70" style={{ height: `${(n / maxHora) * 100}%` }} title={`${h}h: ${n}`} />
                    {h % 3 === 0 && <span className="text-[10px] text-zinc-500">{h}h</span>}
                  </div>
                ))}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
