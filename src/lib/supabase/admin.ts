import { createClient } from "@supabase/supabase-js";

// Client com service_role — bypassa RLS. Usar SÓ em rotas server-side
// que já validaram auth do usuário. Nunca expor no client.
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY não configurado");
  // 30/11: autoRefreshToken desligado. Ligado, cada cliente cria um setInterval de 30 s que nunca para e prende o
  // cliente + o pedido inteiro na memória (painel chegou a 3,3 GB em 3 dias). Vale pra todo createClient no servidor.
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
