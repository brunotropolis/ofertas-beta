import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { createClient } from "@supabase/supabase-js";

// 30/11 · Login do painel por código de 6 dígitos no e-mail (molde do app da mãe).
// Sem tabela nova: o estado fica em app_metadata.login_codigo do próprio usuário (só service_role escreve).
// Código guardado só como HMAC (chave = service role, nunca sai do servidor). Vale 10 min, 5 erros mata o código,
// 3 pedidos por e-mail e 10 por IP a cada 15 min. Só admin/operator do painel recebem; resposta sempre igual.
export const VALIDADE_MS = 10 * 60_000;
export const MAX_ERROS = 5;
export const JANELA_MS = 15 * 60_000;
export const MAX_PEDIDOS = 3;

export interface EstadoCodigo { h?: string; exp?: number; erros?: number; pedidos?: number[] }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface UsuarioPainel { id: string; app_metadata: Record<string, any>; estado: EstadoCodigo }

export function adminDb() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  }) as any;
}

export function hashCodigo(email: string, codigo: string) {
  return createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!).update(`painel:${email}:${codigo}`).digest("hex");
}

export function mesmoHash(a: string, b: string) {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

export function novoCodigo() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function ipDe(request: Request) {
  return (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "?";
}

// pedido de outro site = recusa (o formulário do painel manda JSON da mesma origem)
export function origemOk(request: Request) {
  const o = request.headers.get("origin");
  if (!o) return true;
  try {
    const host = new URL(o).host;
    return host === request.headers.get("x-forwarded-host") || host === request.headers.get("host") || host === "app.buscadorgeek.com.br";
  } catch {
    return false;
  }
}

/** Usuário do painel (admin/operator) pelo e-mail, ou null. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function usuarioDoPainel(db: any, email: string): Promise<UsuarioPainel | null> {
  // "recovery" dá erro pra e-mail sem conta (o "magiclink" poderia criar a conta); não manda e-mail nenhum
  const { data: link, error } = await db.auth.admin.generateLink({ type: "recovery", email });
  const u = link?.user;
  if (error || !u?.id) return null;
  const { data: perfil } = await db.from("profiles").select("role").eq("id", u.id).maybeSingle();
  if (!perfil || !["admin", "operator"].includes(perfil.role)) return null;
  const app_metadata = u.app_metadata || {};
  return { id: u.id, app_metadata, estado: (app_metadata.login_codigo as EstadoCodigo) || {} };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function gravarEstado(db: any, u: UsuarioPainel, estado: EstadoCodigo | null) {
  const { error } = await db.auth.admin.updateUserById(u.id, { app_metadata: { ...u.app_metadata, login_codigo: estado } });
  return !error;
}
