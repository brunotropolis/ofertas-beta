import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { mlDosConcorrentes } from "@/lib/ml-concorrentes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let rodando = false;

/**
 * POST /api/cron/ml-concorrentes: Mercado Livre sem o PC (lib/ml-concorrentes.ts). Chamado pelo n8n
 * "OFERTAS | ML dos concorrentes" de hora em hora. Header x-cron-secret = CRON_SECRET.
 * ?simular=1 só mostra o que entraria · ?minutos=N muda a janela (padrão 70).
 */
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET não configurado" }, { status: 503 });
  if (request.headers.get("x-cron-secret") !== secret) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY não configurado" }, { status: 503 });
  if (rodando) return NextResponse.json({ error: "já tem uma rodada em andamento" }, { status: 409 });
  const u = new URL(request.url);
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  rodando = true;
  try {
    return NextResponse.json(await mlDosConcorrentes(db, {
      minutos: Math.min(360, Math.max(10, Number(u.searchParams.get("minutos")) || 70)), simular: u.searchParams.get("simular") === "1",
      ingestUrl: "https://app.buscadorgeek.com.br/api/ingest", segredo: secret,
    }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  } finally { rodando = false; }
}
