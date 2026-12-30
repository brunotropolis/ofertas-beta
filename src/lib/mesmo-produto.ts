/**
 * 29/12 (Bruno: "pode resolver esses bugs"): o mesmo produto de duas lojas no mesmo dia. A colônia Kaiak Vibe Mini 25 ml saiu
 * 10h50 (Mercado Livre) e 13h59 (Natura): cada loja escreve o nome de um jeito e o código do produto não é o mesmo.
 * Compara as palavras que identificam o produto. Tamanho, quantidade ou volume diferente = produto diferente.
 */
const VAZIAS = new Set(("de da do das dos para pra por com sem em e o a os as um uma ate mais kit novo nova original oficial infantil bebe bebes baby "
  + "crianca criancas menino menina unissex cor cores rosa azul verde branco preto cinza bege sortidas sortido promocao oferta un und unid unidade unidades pecas peca "
  + "pacote pacotes tamanho tam descartavel descartaveis produto natura avon deo").split(" "));
const semAcento = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

function palavras(t: string): Set<string> {
  const s = semAcento(t).replace(/miniatura/g, "mini").replace(/(\d+(?:[.,]\d+)?)\s*(ml|kg|grs?|g|l|cm|m)\b/g, " ").replace(/[^a-z0-9]+/g, " ");
  return new Set(s.split(" ").filter((w) => w.length > 2 && !/^\d+$/.test(w) && !VAZIAS.has(w)));
}
/** medidas do título: volume/peso, contagem e tamanho de fralda ou roupa */
function medidas(t: string): { vol: Set<string>; qtd: Set<string>; tam: Set<string> } {
  const s = semAcento(t);
  return {
    vol: new Set([...s.matchAll(/(\d+(?:[.,]\d+)?)\s*(ml|kg|grs?|g|l)\b/g)].map((m) => m[1].replace(",", ".") + (m[2].startsWith("g") ? "g" : m[2]))),
    qtd: new Set([...s.matchAll(/(\d+)\s*(?:un\b|und\b|unid|fraldas|pecas|produtos|sacos|pcs|pares|livros)/g)].map((m) => m[1])),
    tam: new Set([...s.matchAll(/(?:^|[\s,(-])(rn|pp|p|m|g|gg|xg|xxg|xxxg)(?=$|[\s,)-])/g)].map((m) => m[1])),
  };
}
const bate = (a: Set<string>, b: Set<string>) => !a.size || !b.size || [...a].some((x) => b.has(x));

export function mesmoProduto(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const A = palavras(a), B = palavras(b);
  const menor = Math.min(A.size, B.size);
  if (menor < 2) return false;
  const comum = [...A].filter((x) => B.has(x)).length;
  if (comum / menor < 0.8 || (comum < 3 && comum < menor)) return false;
  const ma = medidas(a), mb = medidas(b);
  return bate(ma.vol, mb.vol) && bate(ma.qtd, mb.qtd) && bate(ma.tam, mb.tam);
}
