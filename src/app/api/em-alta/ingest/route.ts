import { NextResponse } from "next/server";
import { segredoOk, dbServico } from "@/lib/em-alta/auth";
import { gravar, SEGMENTOS, type Item } from "@/lib/em-alta/servidor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/em-alta/ingest — o coletor do PC (scripts/em-alta/coletor_em_alta.mjs) entrega Amazon, ML (mais vendidos) e Google.
// Body { perfil, fonte: amazon|ml|google|shopee, lista, itens[], erro? }. Header x-em-alta-secret.
export async function POST(request: Request) {
  if (!segredoOk(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const b = await request.json().catch(() => ({}));
  const perfil = String(b.perfil || ""), fonte = String(b.fonte || ""), lista = String(b.lista || "").slice(0, 30);
  if (!SEGMENTOS[perfil]) return NextResponse.json({ error: "perfil desconhecido" }, { status: 400 });
  if (!["amazon", "ml", "google", "shopee"].includes(fonte) || !lista) return NextResponse.json({ error: "fonte/lista inválida" }, { status: 400 });
  const itens = Array.isArray(b.itens) ? (b.itens as Item[]) : [];
  try {
    const n = await gravar(dbServico(), perfil, fonte, lista, itens, b.erro ? String(b.erro) : null);
    return NextResponse.json({ ok: true, gravados: n });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
