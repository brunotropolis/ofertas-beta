// Grade da rotina (separada em 21/12 noite pra tela de configurações da campanha mostrar a MESMA grade que o robô usa;
// sem imports de servidor). Explicação e histórico em rotina.ts.
export const ROTINA_LIGADA = true;
export const ROTINA_DESDE = "2026-12-22"; // Bruno 21/12: "para amanhã"
/** Magalu na geral das Maternas só por cupom dos canais (produto solto não sai) */
export const MAGALU_SO_CUPOM = true;
export const PERFIL_MATERNAS_ROTINA = "8e8332fa-ebd8-41d5-948f-21bb6cd27a97";
export type LojaRotina = "ml" | "amazon" | "shopee" | "magalu" | "natura";
export type Grade = Record<number, Partial<Record<LojaRotina, number>>>;

// dia útil: 70 posts (ML 28, Amazon 29, Shopee 8, Natura 5). Magalu fora da grade (21/12, Bruno: "a ideia era postar
// cupom da magalu quando aparecesse nos canais, e vincular o produto que é permitido"): as vagas dela foram pra Amazon.
export const UTIL: Grade = {
  8: { amazon: 5, ml: 1 },
  9: { ml: 4, amazon: 2 },
  10: { ml: 3, amazon: 3 },
  11: { ml: 3, amazon: 3 },
  12: { ml: 3, amazon: 3 },
  13: { ml: 2, amazon: 3, natura: 1 },
  14: { ml: 2, amazon: 3, natura: 1 },
  15: { ml: 3, amazon: 2, shopee: 1 },
  16: { ml: 2, amazon: 3, natura: 1 },
  17: { shopee: 4, ml: 1, amazon: 1 },
  18: { ml: 2, shopee: 1, natura: 1 },
  19: { ml: 1, shopee: 1, natura: 1 },
  20: { ml: 1, shopee: 1, amazon: 1 },
};
// sábado e domingo: 32 posts (ML 16, Amazon 8, Shopee 6, Natura 2)
export const FDS: Grade = {
  9: { ml: 1, amazon: 1, shopee: 1 },
  10: { ml: 1, amazon: 1, natura: 1 },
  11: { ml: 2, amazon: 1 },
  12: { ml: 1, shopee: 1, amazon: 1 },
  13: { ml: 2, amazon: 1 },
  14: { ml: 2, amazon: 1 },
  15: { ml: 1, shopee: 2 },
  16: { ml: 2, shopee: 1 },
  17: { amazon: 2, ml: 1 },
  18: { ml: 1, shopee: 1 },
  19: { ml: 1, natura: 1 },
  20: { ml: 1 },
};

export const totalGrade = (g: Grade) => Object.values(g).reduce((a, h) => a + Object.values(h).reduce((x, n) => x + (n ?? 0), 0), 0);
export const porLojaGrade = (g: Grade) => { const r: Partial<Record<LojaRotina, number>> = {}; for (const h of Object.values(g)) for (const [l, n] of Object.entries(h)) r[l as LojaRotina] = (r[l as LojaRotina] ?? 0) + (n ?? 0); return r; };
