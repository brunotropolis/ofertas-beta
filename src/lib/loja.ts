// 01/12: detecção da loja sem dependência de servidor (o texto do post e a prévia do painel usam também). Saiu do encurtar.ts.
export function lojaGrande(u: string, plataforma?: string | null): string | null {
  if (plataforma === "amazon" || /amazon\.com\.br|amzn\.to|link\.amazon/.test(u)) return "amazon";
  if (plataforma === "shopee" || /shopee\.com\.br/.test(u)) return "shopee";
  if (plataforma === "ml" || /meli\.la\/|mercadolivre\.com\.br/.test(u)) return "ml";
  if (/minhaloja\.natura\.com|natura\.com\.br/.test(u)) return "natura";
  if (plataforma === "magalu" || /magazinevoce\.com\.br|magazineluiza\.com\.br/.test(u)) return "magalu";
  return null;
}
// 30/11 (Bruno: "todos os marketplaces nessas configurações"): loja que chega por rede (Awin, Lomadee, Rakuten)
// ou link direto de outro site = a loja é o site de destino (ued= / url= / murl= da rede, ou a url da oferta).
const LOJA_HOST: Record<string, string> = { epocacosmeticos: "epoca", belezanaweb: "belezanaweb", boticario: "boticario", tokstok: "tokstok" };
export const NOME_LOJA: Record<string, string> = {
  amazon: "AMAZON", ml: "MERCADO LIVRE", shopee: "SHOPEE", magalu: "MAGALU", natura: "NATURA",
  epoca: "ÉPOCA COSMÉTICOS", belezanaweb: "BELEZA NA WEB", boticario: "O BOTICÁRIO", tokstok: "TOK&STOK",
};
const ehRede = (u: string) => /awin1\.com|lmdee\.link|lomadee\.com|linksynergy\.com/.test(u);
const NOSSO = /asofertasmaternas|manualdorecemnascido|lnks\.app\.br|buscadorgeek|brunotropolis/;
function destinoDaRede(u: string): string | null {
  try {
    const x = new URL(u);
    if (/awin1\.com/.test(x.host)) return x.searchParams.get("ued");
    if (/lmdee\.link|lomadee\.com/.test(x.host)) return x.searchParams.get("url");
    if (/linksynergy\.com/.test(x.host)) return x.searchParams.get("murl");
  } catch { /* link estranho */ }
  return null;
}
function lojaDoHost(u: string | null | undefined): string | null {
  if (!u || NOSSO.test(u) || ehRede(u)) return null;
  try {
    const lab = new URL(u).hostname.replace(/^(www|loja|m)\./, "").split(".")[0].replace(/[^a-z]/g, "");
    return lab.length >= 3 ? LOJA_HOST[lab] ?? lab.slice(0, 20) : null;
  } catch { return null; }
}
/** Loja do link: as 5 grandes pelo próprio link; rede/afiliado/site avulso pelo site de destino (urlLoja = url da oferta). */
export function lojaDoLink(u: string, plataforma?: string | null, urlLoja?: string | null): string | null {
  const g = lojaGrande(u, plataforma);
  if (g) return g;
  const destino = ehRede(u) ? destinoDaRede(u) || urlLoja : urlLoja || u;
  return (destino && lojaGrande(destino)) || lojaDoHost(destino) || lojaDoHost(u);
}
export const nomeDaLoja = (loja: string | null) => (loja ? NOME_LOJA[loja] ?? loja.toUpperCase() : "");
// 01/12 (Bruno): bolinha colorida por loja na miniatura; loja nova sem cor = ⚪ (genérica)
const COR_LOJA: Record<string, string> = { amazon: "🟠", ml: "🟡", shopee: "🔴", magalu: "🔵", natura: "🟤", boticario: "🟢" };
export const corDaLoja = (loja: string | null) => (loja ? COR_LOJA[loja] ?? "⚪" : "");
