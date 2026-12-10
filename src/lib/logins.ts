/**
 * Quem deslogou (10/Dez, Bruno: "precisamos criar um alerta de quem deslogou, não pode ficar 3 dias sem postar uma
 * plataforma"). Em 07/12 o ML caiu e o alerta saiu uma vez só, escrito "coletor sem oferta nova", no meio de outros 44.
 * Aqui cada item diz o que caiu e o que fazer; o n8n "OFERTAS | Alerta Saúde" manda separado e repete até voltar.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { testarSessoesMl } from "@/lib/encurtar";

export type Login = { id: string; nome: string; caiu: boolean; motivo: string; fazer: string };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function checarLogins(db: SupabaseClient<any>): Promise<Login[]> {
  const brt = new Date(Date.now() - 3 * 3600_000);
  const min = brt.getUTCHours() * 60 + brt.getUTCMinutes();
  const minutos = (iso?: string | null) => (iso ? (Date.now() - Date.parse(iso)) / 60_000 : Infinity);
  const out: Login[] = [];

  // robô do ML no PC (roda 8h05 a 19h35, de 30 em 30 min)
  if (min >= 9 * 60 && min <= 19 * 60 + 50) {
    const { data, error } = await db.from("monitor_resumo").select("atualizado_em, dados").eq("id", 91).maybeSingle();
    if (!error && data) {
      const estado = (data.dados as { estado?: string } | null)?.estado, velho = minutos(data.atualizado_em) > 90;
      out.push({ id: "robo-ml", nome: "Mercado Livre (robô do PC)", caiu: velho || estado !== "ok",
        motivo: velho ? `o robô não dá sinal há ${Math.round(minutos(data.atualizado_em))} min (PC desligado, sem internet ou travado)`
          : estado === "reserva" ? "o login do robô caiu; os posts seguem saindo pelo login reserva"
          : estado === "deslogado" ? "o login caiu: ele acha produto, mas não gera o nosso link" : "o Mercado Livre bloqueou a leitura (pedindo verificação)",
        fazer: velho ? "ligar o PC" : "chamar a Garimpeira e dizer: abre o login do Mercado Livre" });
    }
    const { data: mg, error: e2 } = await db.from("magalu_produtos").select("lido_em").not("lido_em", "is", null).order("lido_em", { ascending: false }).limit(1).maybeSingle();
    if (!e2) out.push({ id: "robo-magalu", nome: "Magalu (robô do PC)", caiu: minutos(mg?.lido_em) > 240, motivo: "nenhum preço lido há mais de 4 horas", fazer: "conferir se o PC está ligado" });
  }
  // sessão do ML que o servidor usa (Telegram, concorrentes e etiqueta por grupo): testa de meia em meia hora
  if (min % 30 < 5) {
    const ok = await testarSessoesMl();
    if (ok !== null) out.push({ id: "sessao-ml", nome: "Mercado Livre (conta do Manual no Chrome)", caiu: !ok, motivo: "o servidor não consegue gerar link com a conta do Manual", fazer: "entrar no Mercado Livre no Chrome do Manual" });
  }
  return out;
}
