// Simula um dia da geral (só leitura): hora a hora, com o estoque de agora. argv[2] = util | fds
import fs from "node:fs";
for (const l of fs.readFileSync("D:/CLAUDE/ofertas-beta/.env.local", "utf8").split(/\r?\n/)) { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) process.env[m[1]] ??= m[2].replace(/^["']|["']$/g, ""); }
const util = process.argv[2] !== "fds";
const real = Date.now.bind(Date);
const hoje = new Date(real() - 108e5).toISOString().slice(0, 10);
let agora = real(); Date.now = () => agora;
Date.prototype.getUTCDay = function () { return util ? 1 : 0; };
const { createClient } = await import("file:///D:/CLAUDE/ofertas-beta/node_modules/@supabase/supabase-js/dist/index.mjs");
const A: any = await import("file:///D:/CLAUDE/ofertas-beta/src/lib/auto-enqueue.ts"); const E = A.escolherOfertas ? A : A.default;
const G: any = await import("file:///D:/CLAUDE/ofertas-beta/src/lib/rotina-grade.ts"); const g = G.UTIL ? G : G.default;
const db: any = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const acc: any[] = [];
const falso = (data: any) => { const p: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? (ok: any) => ok({ data, error: null }) : () => p), apply: () => p }); return p; };
const proxy: any = new Proxy(db, { get(t, k) {
  if (k !== "from") return typeof t[k] === "function" ? t[k].bind(t) : t[k];
  return (tab: string) => { const b = t.from(tab); return new Proxy(b, { get(q: any, m) {
    if (["insert", "update", "upsert", "delete"].includes(String(m))) return () => falso(null);
    if (m === "select" && tab === "publication_queue") return (s: string, ...r: any[]) => (s.startsWith("status, published_at, offer") ? falso(acc.slice()) : s.startsWith("offer:offers(platform") ? falso([]) : q.select(s, ...r));
    return typeof q[m] === "function" ? q[m].bind(q) : q[m];
  } }); };
} });
const { data: c } = await db.from("campaigns").select("*").eq("id", "c3fa658f-fb1d-4a65-a978-3576506e62a0").single();
const fim: any[] = [];
for (const h of Object.keys(util ? g.UTIL : g.FDS).map(Number)) {
  agora = Date.parse(`${hoje}T${String(h).padStart(2, "0")}:05:00-03:00`);
  const n = Object.values((util ? g.UTIL : g.FDS)[h]).reduce((a: any, b: any) => a + b, 0) as number;
  for (let i = 0; i < n; i++) {
    const [o] = await E.escolherOfertas(proxy, c, 1, `${hoje}T03:00:00.000Z`); if (!o) { console.log(h, "sem oferta"); break; }
    const { data: f } = await db.from("offers").select("title, platform, kind, source, source_ref, url, affiliate_url, campeao, price_current, perfil_id, coupon_code").eq("id", o.id).single();
    acc.push({ status: "published", published_at: new Date(agora).toISOString(), offer: f }); fim.push([h, f]);
  }
}
const L: any = {}; for (const [, f] of fim) { const k = /natura/.test(f.url + f.affiliate_url) ? "natura" : f.platform; L[k] = (L[k] || 0) + 1; }
console.log("total", fim.length, L);
for (const [h, f] of fim) if (f.platform === "ml") console.log(h, f.kind === "cupom" ? "CUPOM" : "R$" + f.price_current, f.source, f.coupon_code || "", "|", (f.title || "").slice(0, 80));
