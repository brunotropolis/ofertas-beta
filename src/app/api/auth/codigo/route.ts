import { NextResponse } from "next/server";
import { z } from "zod";
import { JANELA_MS, MAX_PEDIDOS, VALIDADE_MS, adminDb, gravarEstado, hashCodigo, ipDe, novoCodigo, origemOk, usuarioDoPainel } from "@/lib/login-codigo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/auth/codigo { email } — manda o código de 6 dígitos. Resposta sempre igual (não revela quem tem conta). */
const ok = () => NextResponse.json({ ok: true });
const porIp = new Map<string, number[]>();

export async function POST(request: Request) {
  if (!origemOk(request)) return NextResponse.json({ error: "origem" }, { status: 403 });
  const ip = ipDe(request);
  const agora = Date.now();
  const lista = (porIp.get(ip) || []).filter((t) => agora - t < JANELA_MS);
  if (lista.length >= 10) return ok();
  porIp.set(ip, [...lista, agora]);

  const parsed = z.object({ email: z.string().email().max(200) }).safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return ok();
  const email = parsed.data.email.trim().toLowerCase();
  const resendKey = process.env.RESEND_API_KEY;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !resendKey) {
    console.error("[codigo] faltando SUPABASE_SERVICE_ROLE_KEY ou RESEND_API_KEY");
    return ok();
  }
  const db = adminDb();
  const u = await usuarioDoPainel(db, email);
  if (!u) return ok();

  const pedidos = (u.estado.pedidos || []).filter((t) => agora - t < JANELA_MS);
  if (pedidos.length >= MAX_PEDIDOS) return ok();

  const codigo = novoCodigo(); // pedido novo substitui o anterior
  if (!(await gravarEstado(db, u, { h: hashCodigo(email, codigo), exp: agora + VALIDADE_MS, erros: 0, pedidos: [...pedidos, agora] }))) {
    console.error("[codigo] não gravou o estado");
    return ok();
  }

  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#222;max-width:480px">
    <p>Seu código pra entrar no painel de ofertas:</p>
    <p style="font-size:32px;font-weight:bold;letter-spacing:6px;color:#f26522;margin:16px 0">${codigo}</p>
    <p style="color:#666;font-size:13px">Vale por 10 minutos e só funciona uma vez. Se não foi você, é só ignorar este e-mail.</p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: "Painel de Ofertas <no-reply@manualdorecemnascido.com.br>",
      to: [email],
      subject: `${codigo} é seu código do painel de ofertas`,
      html,
    }),
  });
  if (!r.ok) console.error("[codigo] resend", r.status, (await r.text()).slice(0, 200));
  return ok();
}
