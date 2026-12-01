import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

type CookieToSet = { name: string; value: string; options?: Record<string, unknown> };

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  // Whitelist explícita de rotas públicas. Adicionar /api/webhooks/* aqui quando
  // chegarem endpoints chamados por sistemas externos (Telegram, Greenn, etc).
  // /api/ingest e /api/cron têm auth própria por secret (x-ingest-secret / x-cron-secret).
  // /redefinir-senha só funciona com o token de uso único do link de recuperação (gerado pelo admin).
  // /api/vendas/import: robô de vendas do ML (n8n) — auth própria x-import-secret = CRON_SECRET.
  // /esqueci-senha + /api/auth/esqueci: pedido de link (só envia pra admin/operator; resposta sempre igual).
  // /api/auth/codigo (+/verificar): login por código no e-mail (30/11); só admin/operator recebe, resposta sempre igual.
  // /api/cliques: o encurtador avisa cada clique — auth própria x-cliques-secret = CLIQUES_SECRET.
  // /api/extensao/sessao: extensão "Sessões de Afiliado" (16/Nov) — auth própria x-extensao-secret = EXTENSAO_SECRET.
  // /api/extensao/eu: auth própria (código pessoal bgx_ no Authorization). /privacidade-extensao: página pública da Chrome Web Store.
  // /api/entrar/[slug]: distribuidor de leads nos grupos (destino público do asofertasmaternas.com.br); só redireciona.
  const PUBLIC_PATHS = ["/login", "/redefinir-senha", "/esqueci-senha", "/api/auth/esqueci", "/api/auth/codigo", "/api/cron", "/api/ingest", "/api/em-alta/ingest", "/api/keywords/collector", "/api/vendas/import", "/api/entrar", "/api/cliques", "/api/extensao/sessao", "/api/extensao/eu", "/api/extensao/amazon-links", "/api/extensao/magalu", "/privacidade-extensao"];
  const isPublic = PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(p + "/")
  );
  const isApi = pathname.startsWith("/api/");
  const isAuthPage = pathname.startsWith("/login");

  if (!user && !isPublic) {
    // Pra rotas API, devolver 401 JSON em vez de redirect HTML (mais util pra clients fetch).
    if (isApi) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = pathname === "/extensao" ? `?next=${encodeURIComponent(pathname + request.nextUrl.search)}` : "";
    return NextResponse.redirect(url);
  }

  if (user && isAuthPage) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|apple-icon|icon|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|webmanifest|json)$).*)",
  ],
};
