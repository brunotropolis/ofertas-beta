// 16/12/2026 (Bruno: "verificar se todos os links estão funcionando antes de postar"). O carteiro segue o link
// que vai no post até o fim e só deixa sair se: (1) não dá página inexistente; (2) leva a nossa marca de afiliado
// da loja; (3) no ML, não cai na nossa vitrine de listas em vez do produto. Erro de rede ou loja que barra robô
// (Amazon 503) não segura o post: só o que foi conferido e está errado barra.
// Desfazer = CONFERIR_LINK_LIGADO = false.
export const CONFERIR_LINK_LIGADO = true;

const MARCA: Record<string, RegExp> = {
  amazon: /[?&]tag=(mrnof|manualdorec|buscadorgeek|onamzmanual)[\w-]*/i,
  ml: /\/social\/manualdorecemnascido|matt_word=/i,
  magalu: /onelink\.me\/589508454|magazinevoce\.com\.br\/(magazine)?manualdorn/i,
  natura: /consultoria=manualdorecemnascido/i,
  shopee: /s\.shopee\.com\.br|an_18177790005/i,
};

export type Conferencia = { ok: boolean; motivo?: string; final?: string; conferido: boolean };

export async function conferirLink(link: string, loja: string | null | undefined): Promise<Conferencia> {
  const l = (loja || "").toLowerCase();
  let u = link, cadeia = link, status = 0;
  try {
    for (let i = 0; i < 6; i++) {
      const r = await fetch(u, {
        redirect: "manual",
        headers: { "user-agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36" },
        signal: AbortSignal.timeout(8000),
      });
      status = r.status;
      const loc = r.headers.get("location");
      if (!loc || status < 300 || status >= 400) break;
      u = new URL(loc, u).href;
      cadeia += " " + u;
      // onelink do Magalu e app store: a marca já está no link; não precisa seguir até a loja de apps
      if (/apps\.apple\.com|play\.google\.com/.test(u)) break;
    }
  } catch {
    return { ok: true, conferido: false, final: u };
  }
  if (status === 404 || status === 410) return { ok: false, conferido: true, motivo: `página não existe (${status})`, final: u };
  // 26/12: a loja da Natura (minhaloja) saiu do ar em manutenção, 503 pra todo mundo, e o post ia assim mesmo. Ela não
  // barra robô com 5xx (a Amazon barra), então 5xx na Natura = loja fora do ar: não sai, o coletor traz outro depois.
  if (l === "natura" && status >= 500) return { ok: false, conferido: true, motivo: `loja da Natura fora do ar (${status})`, final: u };
  if (status >= 500 || status === 403 || status === 429) return { ok: true, conferido: false, final: u };
  const marca = MARCA[l];
  if (marca && !marca.test(cadeia)) return { ok: false, conferido: true, motivo: `link sem a nossa marca de afiliado (${l})`, final: u };
  if (l === "ml" && /\/social\/manualdorecemnascido\/lists/.test(u)) return { ok: false, conferido: true, motivo: "ML cai na vitrine de listas, não no produto", final: u };
  if (/mercadolivre\.com\.br\/?$|amazon\.com\.br\/?$|shopee\.com\.br\/?$/.test(u)) return { ok: false, conferido: true, motivo: "cai na página inicial da loja", final: u };
  return { ok: true, conferido: true, final: u };
}
