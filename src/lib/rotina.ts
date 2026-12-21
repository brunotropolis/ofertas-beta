// Rotina do dia da geral das Ofertas Maternas (21/12/2026, Bruno: "monta um cronograma de postagens similar ao que era
// a equipe manual, e incluir alguns posts até as 20h... aplique todos os ajustes para amanhã").
//
// Base medida: posts da equipe manual no grupo #1 em abr, mai, jun e ago/2026 (86 dias úteis, 35 de fim de semana),
// contados por hora e por loja. Dia útil da equipe: 62 posts (8h 7,8, quase tudo fralda da Amazon; 9h 7,6 com ML 4,6;
// 10h às 16h ~6 por hora, ML e Amazon meio a meio, Magalu ao meio-dia; 17h = hora da Shopee, 4,1 de 5,6).
// Fim de semana da equipe: 28 posts, ~3 por hora das 9h às 17h, mais ML.
// 18h às 20h é a parte nova: a equipe parava às 18h, mas 37% das compras da Shopee da época dela vieram de clique
// depois das 18h, e os posts da noite do robô venderam igual ou melhor (ML 27% x 16%, Shopee 30% x 26%).
// O envio do robô aguenta ~6 posts por hora (medido 18 e 21/12: 5 a 7, cada post vai pra ~198 grupos), por isso
// nenhuma hora passa de 6 (revisão 21/12 noite: 8h e 9h eram 7 e não cabiam).
//
// Como funciona: a hora diz QUANTOS posts e de QUAL loja; as regras de sempre (auto-enqueue.ts: fralda, cupom,
// campeão, teto de preço, categorias da campanha) escolhem o produto dentro da loja. Cupom fresco e oferta
// exclusiva seguem furando a fila e contam na loja deles.
// Janela: a da grade (dia útil 8h às 20h59, fim de semana 9h às 20h59), no enfileirar e no envio; campaigns.auto_window_end
// fica 18 e só volta a valer se a rotina for desligada.
// Desfazer: ROTINA_LIGADA = false + deploy (volta o ritmo fixo, o mix do dia inteiro e a janela 8h às 18h).
import { plantaoHoje } from "@/lib/plantao";
import { ehDiaFritar } from "@/lib/auto-enqueue";

export const ROTINA_LIGADA = true;
export const ROTINA_DESDE = "2026-12-22"; // Bruno 21/12: "para amanhã"
/** Magalu na geral das Maternas só por cupom dos canais (produto solto não sai) */
export const MAGALU_SO_CUPOM = true;
export const PERFIL_MATERNAS_ROTINA = "8e8332fa-ebd8-41d5-948f-21bb6cd27a97";
export type LojaRotina = "ml" | "amazon" | "shopee" | "magalu" | "natura";
type Grade = Record<number, Partial<Record<LojaRotina, number>>>;

// dia útil: 70 posts (ML 28, Amazon 29, Shopee 8, Natura 5). Magalu fora da grade (21/12, Bruno: "a ideia era postar
// cupom da magalu quando aparecesse nos canais, e vincular o produto que é permitido"): as vagas dela foram pra Amazon.
const UTIL: Grade = {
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
const FDS: Grade = {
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

const brt = () => new Date(Date.now() - 3 * 3600_000);
export const fimDeSemanaRotina = () => { const d = brt().getUTCDay(); return d === 0 || d === 6; };

/** a rotina vale pra esta campanha agora? (só a geral das Maternas; dia de plantão segue o plantão) */
export function usaRotina(c: { perfil_id?: string | null; categoria?: string | null }): boolean {
  return ROTINA_LIGADA && brt().toISOString().slice(0, 10) >= ROTINA_DESDE && c.perfil_id === PERFIL_MATERNAS_ROTINA && (c.categoria ?? "geral") === "geral" && !plantaoHoje() && !ehDiaFritar();
}
export function gradeDaHora(h = brt().getUTCHours()): Partial<Record<LojaRotina, number>> {
  return (fimDeSemanaRotina() ? FDS : UTIL)[h] ?? {};
}
/** grade da próxima hora (a fila de 2 se abastece pra ela quando a hora atual já está completa) */
export const gradeProx = () => gradeDaHora(brt().getUTCHours() + 1);
export const alvoDaHora = (h?: number) => Object.values(gradeDaHora(h)).reduce((a, b) => a + (b ?? 0), 0);
export const totalDoDia = () => Object.keys(fimDeSemanaRotina() ? FDS : UTIL).reduce((a, h) => a + alvoDaHora(+h), 0);
export const janelaRotina = () => { const hs = Object.keys(fimDeSemanaRotina() ? FDS : UTIL).map(Number); return { ini: Math.min(...hs), fim: Math.max(...hs) + 1 }; };
/** início da hora atual (BRT) em ISO UTC */
export const horaBrt = () => brt().getUTCHours();
export function inicioDaHora(): string {
  const d = brt(); d.setUTCMinutes(0, 0, 0); return new Date(d.getTime() + 3 * 3600_000).toISOString();
}
/** quantos posts a hora já devia ter soltado até este minuto (espalha por igual dentro da hora) */
export const devidoAteAgora = () => Math.ceil(alvoDaHora() * (brt().getUTCMinutes() + 1) / 60);

/** loja do post, do jeito da rotina (Natura e Avon pela loja da Day) */
export function lojaRotina(o: { platform?: string | null; url?: string | null; affiliate_url?: string | null }): LojaRotina | "outra" {
  if (/natura\.com/i.test(`${o.url ?? ""} ${o.affiliate_url ?? ""}`)) return "natura";
  const p = (o.platform ?? "").toLowerCase();
  return p === "ml" || p === "amazon" || p === "shopee" || p === "magalu" ? p : "outra";
}
/** lojas atrasadas na hora, da mais atrasada pra menos */
export function lojasAtrasadas(feitosNaHora: Map<string, number>, h?: number): LojaRotina[] {
  return (Object.entries(gradeDaHora(h)) as [LojaRotina, number][])
    .map(([l, n]) => [l, n - (feitosNaHora.get(l) ?? 0)] as [LojaRotina, number])
    .filter(([, d]) => d > 0).sort((a, b) => b[1] - a[1]).map(([l]) => l);
}
