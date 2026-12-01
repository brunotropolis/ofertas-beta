import { createClient } from "@supabase/supabase-js";
import { createHmac, timingSafeEqual } from "crypto";

// Segredo próprio da aba Em alta (header x-em-alta-secret). Não é o CRON_SECRET compartilhado: é derivado da chave de
// serviço (HMAC "em-alta-v1"), que só vive no env do servidor e no cofre. Assim não precisa de env nova no painel;
// o coletor do PC calcula igual (scripts/em-alta/coletor_em_alta.mjs). Trocar = mudar o "v1" nos dois lados.
export function segredoEmAlta(): string | null {
  if (process.env.EM_ALTA_SECRET) return process.env.EM_ALTA_SECRET;
  const k = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return k ? createHmac("sha256", k).update("em-alta-v1").digest("hex") : null;
}
export function segredoOk(request: Request): boolean {
  const s = segredoEmAlta();
  const h = request.headers.get("x-em-alta-secret");
  if (!s || !h || s.length !== h.length) return false;
  return timingSafeEqual(Buffer.from(s), Buffer.from(h));
}
export function dbServico() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } }) as any;
}
