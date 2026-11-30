"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { Logo } from "@/components/layout/logo";
import { ArrowRight } from "lucide-react";

// 30/11: entrar por código de 6 dígitos no e-mail (padrão); senha continua como opção.
type Modo = "email" | "codigo" | "senha";

const campo =
  "w-full px-4 py-3 bg-zinc-900/70 border border-zinc-800 rounded-xl text-zinc-100 text-sm placeholder-zinc-600 focus:outline-none focus:border-orange-500/60 focus:ring-2 focus:ring-orange-500/20 transition";
const rotulo = "block text-[11px] uppercase tracking-wider font-medium text-zinc-500 mb-2";
const botao =
  "group w-full flex items-center justify-center gap-2 py-3 px-4 bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-400 hover:to-orange-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-medium text-sm rounded-xl transition-all glow-orange-sm hover:glow-orange";

export default function LoginPage() {
  const router = useRouter();
  const [modo, setModo] = useState<Modo>("email");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [loading, setLoading] = useState(false);

  function seguir() {
    // volta pra onde a pessoa estava (só caminho interno; usado pela conexão da extensão)
    const next = new URLSearchParams(window.location.search).get("next") || "";
    router.push(next.startsWith("/") && !next.startsWith("//") ? next : "/inicio");
    router.refresh();
  }

  async function pedirCodigo(e?: React.FormEvent) {
    e?.preventDefault();
    setLoading(true);
    setError("");
    try {
      await fetch("/api/auth/codigo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      setModo("codigo");
      setCodigo("");
      setAviso(`Se esse e-mail tem acesso ao painel, o código chegou em ${email}. Vale 10 minutos.`);
    } catch {
      setError("Não deu pra enviar agora. Tenta de novo.");
    }
    setLoading(false);
  }

  async function conferirCodigo(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const r = await fetch("/api/auth/codigo/verificar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, codigo }),
    }).catch(() => null);
    if (r?.ok) return seguir();
    setError("Código inválido ou vencido");
    setLoading(false);
  }

  async function entrarComSenha(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    const { error } = await createClient().auth.signInWithPassword({ email, password });
    if (error) {
      setError("Email ou senha inválidos");
      setLoading(false);
    } else seguir();
  }

  const trocar = (m: Modo) => {
    setModo(m);
    setError("");
    setAviso("");
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-ambient px-4 relative overflow-hidden">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 h-[480px] w-[480px] rounded-full blur-[120px] opacity-40"
        style={{ background: "radial-gradient(circle, #ff6b35 0%, transparent 70%)" }}
      />

      <div className="relative w-full max-w-sm">
        <div className="flex flex-col items-center mb-10">
          <Logo size="lg" />
        </div>

        <form
          onSubmit={modo === "email" ? pedirCodigo : modo === "codigo" ? conferirCodigo : entrarComSenha}
          className="glass rounded-2xl p-7 space-y-5 shadow-soft"
        >
          {modo !== "codigo" && (
            <div>
              <label className={rotulo}>Email</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="email" className={campo} placeholder="seu@email.com" />
            </div>
          )}

          {modo === "codigo" && (
            <div>
              <label className={rotulo}>Código do e-mail</label>
              <input
                value={codigo}
                onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))}
                required
                autoFocus
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                className={`${campo} text-center text-2xl tracking-[0.5em] font-semibold`}
                placeholder="000000"
              />
              {aviso && <p className="mt-2 text-xs text-zinc-400">{aviso}</p>}
            </div>
          )}

          {modo === "senha" && (
            <div>
              <label className={rotulo}>Senha</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" className={campo} placeholder="••••••••" />
            </div>
          )}

          {error && <div className="bg-red-500/10 border border-red-500/30 rounded-xl px-3 py-2 text-red-400 text-xs">{error}</div>}

          <button type="submit" disabled={loading || (modo === "codigo" && codigo.length !== 6)} className={botao}>
            {loading ? (modo === "email" ? "Enviando..." : "Entrando...") : (
              <>
                {modo === "email" ? "Receber código no e-mail" : "Entrar"}
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" strokeWidth={2} />
              </>
            )}
          </button>

          <div className="flex flex-col items-center gap-2 text-xs text-zinc-500">
            {modo === "codigo" && (
              <>
                <button type="button" onClick={() => pedirCodigo()} disabled={loading} className="hover:text-orange-300">Mandar outro código</button>
                <button type="button" onClick={() => trocar("email")} className="hover:text-orange-300">Usar outro e-mail</button>
              </>
            )}
            {modo === "email" && <button type="button" onClick={() => trocar("senha")} className="hover:text-orange-300">Entrar com senha</button>}
            {modo === "senha" && (
              <>
                <button type="button" onClick={() => trocar("email")} className="hover:text-orange-300">Entrar com código no e-mail</button>
                <a href="/esqueci-senha" className="hover:text-orange-300">Esqueci minha senha</a>
              </>
            )}
          </div>
        </form>

        <p className="text-center text-[11px] text-zinc-600 mt-6 tracking-wide">painel interno · acesso restrito</p>
      </div>
    </div>
  );
}
