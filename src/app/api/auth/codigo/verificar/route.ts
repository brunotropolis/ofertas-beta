import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { MAX_ERROS, adminDb, gravarEstado, hashCodigo, mesmoHash, origemOk, usuarioDoPainel } from "@/lib/login-codigo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/auth/codigo/verificar { email, codigo } — confere o código e abre a sessão (cookie do Supabase). */
const falha = () => NextResponse.json({ error: "Código inválido ou vencido" }, { status: 400 });

export async function POST(request: Request) {
  if (!origemOk(request)) return NextResponse.json({ error: "origem" }, { status: 403 });
  const parsed = z
    .object({ email: z.string().email().max(200), codigo: z.string().regex(/^\d{6}$/) })
    .safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return falha();
  const email = parsed.data.email.trim().toLowerCase();
  const db = adminDb();

  // usuarioDoPainel reconfere admin/operator (a conta pode ter perdido o acesso depois do pedido)
  const u = await usuarioDoPainel(db, email);
  const e = u?.estado;
  if (!u || !e?.h || !e.exp || e.exp < Date.now() || (e.erros ?? 0) >= MAX_ERROS) return falha();

  if (!mesmoHash(e.h, hashCodigo(email, parsed.data.codigo))) {
    const erros = (e.erros ?? 0) + 1;
    // 5 erros: apaga o código (precisa pedir outro); mantém os pedidos pra valer o limite
    await gravarEstado(db, u, erros >= MAX_ERROS ? { pedidos: e.pedidos } : { ...e, erros });
    return falha();
  }
  // uso único: apaga o código antes de abrir a sessão
  if (!(await gravarEstado(db, u, { pedidos: e.pedidos }))) return falha();

  const { data: link, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
  if (error || !link?.properties?.hashed_token) return falha();
  const supabase = await createClient();
  const { error: e2 } = await supabase.auth.verifyOtp({ token_hash: link.properties.hashed_token, type: "magiclink" });
  if (e2) {
    console.error("[codigo] verifyOtp", e2.message);
    return falha();
  }
  return NextResponse.json({ ok: true });
}
