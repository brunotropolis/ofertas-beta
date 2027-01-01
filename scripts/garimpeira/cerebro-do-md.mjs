// 01/01/2027: refaz .saida/cerebro.json a partir do CEREBRO.md, pra máquina que não tem a exportação do WhatsApp da equipe
// (o original só existe no desktop). Só escreve se o arquivo não existir. Diferença: 5 campeões por família em vez de 8.
import fs from "node:fs";
const saida = new URL("./.saida/cerebro.json", import.meta.url);
if (fs.existsSync(saida)) { console.log("cerebro.json já existe, nada feito"); process.exit(0); }
const md = fs.readFileSync(new URL("./CEREBRO.md", import.meta.url), "utf8");
const num = (s) => { const v = parseFloat(String(s).replace(/[^\d.,-]/g, "").replace(",", ".")); return Number.isFinite(v) ? v : null; };
const familias = [];
const tabela = md.split("## Por família")[1].split("\n## ")[0];
for (const l of tabela.split(/\r?\n/).filter((x) => /^\| (?!Família)/.test(x))) {
  const c = l.split("|").slice(1, -1).map((x) => x.trim());
  const [pe, pa] = c[4].split(">"), [me, ma] = c[6].split(">");
  familias.push({ familia: c[0], fase: c[1], equipe: { vendas_semana: num(c[2]), posts_dia: num(pe), vendas_por_post: num(c[5]), preco_mediano: num(me) },
    agora: { vendas_semana: num(c[3]), posts_dia: num(pa), preco_mediano: num(ma) }, meses_fortes: c[7].split(",").map(Number).filter(Boolean), campeoes_da_equipe: [] });
}
for (const bloco of md.split("\n### ").slice(1)) {
  const f = familias.find((x) => x.familia === bloco.split(/\r?\n/)[0].trim()); if (!f) continue;
  for (const l of bloco.split("\n## ")[0].split(/\r?\n/)) {
    const m = l.match(/^- (.*) · (\d+) dias · (.*?) · (R\$ \d+|-) · ML vendeu (\d+)/); if (!m) continue;
    f.campeoes_da_equipe.push({ produto: m[1].trim(), dias_postado: +m[2], lojas: Object.fromEntries(m[3].split("/").map((x) => [x, 1])), preco_mediano: num(m[4]), ml_vendido_mar_out: +m[5] });
  }
}
if (familias.length < 20) throw new Error("só " + familias.length + " famílias lidas do CEREBRO.md");
fs.mkdirSync(new URL("./.saida/", import.meta.url), { recursive: true });
fs.writeFileSync(saida, JSON.stringify({ gerado_em: (md.match(/Gerado em (\S+)/) || [])[1], origem: "CEREBRO.md", familias }, null, 1));
console.log(familias.length, "famílias,", familias.reduce((a, f) => a + f.campeoes_da_equipe.length, 0), "campeões");
