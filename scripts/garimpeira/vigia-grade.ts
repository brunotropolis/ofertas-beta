// Vigia da grade (21/12, Bruno: "como podemos fazer para que isso realmente funcione como fizemos o mapeamento hoje").
// Roda de hora em hora (tarefa do Windows Ofertas-VigiaGrade, 9h a 21h, aos 05 min). Olha a hora que acabou de
// fechar na geral das Maternas e compara com a grade (src/lib/rotina.ts): total, cada loja, Magalu fora, cupom
// vencido/montada barrada no log. Desviou = aviso na Central de Avisos (resumo 12h/18h; urgente se a hora ficou
// vazia). Grava o placar do dia em .saida/vigia-<dia>.json.
// Uso: npx tsx --tsconfig tsconfig.json scripts/garimpeira/vigia-grade.ts [--hora 14] [--teste]
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { gradeDaHora, lojaRotina, ROTINA_DESDE } from "../../src/lib/rotina";
// @ts-expect-error módulo .mjs sem tipos
import { todos } from "./_db.mjs";

const CAMPANHA = "c3fa658f-fb1d-4a65-a978-3576506e62a0"; // OFERTAS MATERNAS (geral)
const args = process.argv.slice(2);
const TESTE = args.includes("--teste");
const brt = new Date(Date.now() - 3 * 3600_000);
const dia = brt.toISOString().slice(0, 10);
const hArg = args.indexOf("--hora");
const h = hArg >= 0 ? +args[hArg + 1] : brt.getUTCHours() - 1; // a hora que acabou de fechar
const ini = new Date(`${dia}T${String(h).padStart(2, "0")}:00:00-03:00`).toISOString();
const fim = new Date(`${dia}T${String(h + 1).padStart(2, "0")}:00:00-03:00`).toISOString();

function env(k: string): string {
  const l = readFileSync("D:/CLAUDE/.env.meta", "utf8").split(/\r?\n/).find((x) => x.startsWith(k + "="));
  return l ? l.slice(l.indexOf("=") + 1).trim().replace(/^['"]|['"]$/g, "") : "";
}

async function avisar(nivel: "urgente" | "resumo", chave: string, texto: string) {
  if (TESTE) return console.log(`AVISO (${nivel}):`, texto);
  const r = await fetch("https://avisos.brunotropolis.com.br/avisar", {
    method: "POST", headers: { "x-avisos-secret": env("AVISOS_SECRET"), "content-type": "application/json" },
    body: JSON.stringify({ origem: "ofertas-maternas", chave, nivel, texto }),
  });
  console.log("aviso", r.status);
}

(async () => {
  if (dia < ROTINA_DESDE && !args.includes("--forcar")) return console.log("rotina ainda não começou");
  const grade = gradeDaHora(h);
  const alvo = Object.values(grade).reduce((a, b) => a + (b ?? 0), 0);
  if (!alvo) return console.log(`hora ${h}: fora da grade`);
  const fila = await todos(`publication_queue?select=id,published_at,created_by,offer:offers(title,platform,url,affiliate_url,promo_meta)&campaign_ids=cs.{${CAMPANHA}}&status=eq.published&published_at=gte.${ini}&published_at=lt.${fim}`);
  const auto = fila.filter((q: { created_by: string | null }) => !q.created_by);
  const saiu: Record<string, number> = {};
  for (const q of auto) { const l = lojaRotina(q.offer ?? {}); saiu[l] = (saiu[l] ?? 0) + 1; }
  const erros = await todos(`publication_log?select=error_message&campaign_id=eq.${CAMPANHA}&status=eq.error&sent_at=gte.${ini}&sent_at=lt.${fim}`);
  const motivos: Record<string, number> = {};
  for (const e of erros) { const m = String(e.error_message || "").split(":")[0].slice(0, 40); motivos[m] = (motivos[m] ?? 0) + 1; }
  const montadas = auto.filter((q: { offer?: { promo_meta?: { montada?: unknown } } }) => q.offer?.promo_meta?.montada).length;

  const problemas: string[] = [];
  const total = auto.length;
  if (total < alvo - 1) problemas.push(`saíram ${total} de ${alvo}`);
  for (const [l, n] of Object.entries(grade)) if ((saiu[l] ?? 0) < (n ?? 0) - 1) problemas.push(`${l} ${saiu[l] ?? 0} de ${n}`);
  if (saiu.magalu) problemas.push(`saiu Magalu (${saiu.magalu}), devia estar fora da geral`);
  if (total > alvo + 2) problemas.push(`saíram ${total}, grade pede ${alvo}`);

  const linha = { dia, hora: h, alvo, grade, total, saiu, montadas, erros: motivos, problemas };
  mkdirSync("scripts/garimpeira/.saida", { recursive: true });
  const arq = `scripts/garimpeira/.saida/vigia-${dia}.json`;
  let hist: unknown[] = [];
  try { hist = JSON.parse(readFileSync(arq, "utf8")); } catch {}
  hist = (hist as { hora: number }[]).filter((x) => x.hora !== h).concat(linha);
  writeFileSync(arq, JSON.stringify(hist, null, 1));
  console.log(JSON.stringify(linha));

  if (problemas.length) {
    const nivel = total === 0 ? "urgente" : "resumo";
    await avisar(nivel, `grade-${dia}-${h}`, `Ofertas Maternas, grade das ${h}h: ${problemas.join("; ")}.` + (Object.keys(motivos).length ? ` Barrados: ${Object.entries(motivos).map(([k, v]) => `${k} ${v}`).join(", ")}.` : ""));
  }
})();
