// Rodar na página https://www.magazinevoce.com.br/admin/minhas-vendas/ultimas-vendas (Chrome do Manual, logado como influenciador).
// Lê os pedidos da tela, SEM nome de cliente, e baixa leitor_magalu.json na pasta Downloads. Devolve um resumo.
(() => {
  const num = (s) => parseFloat(String(s || "").replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3})/g, "").replace(",", ".")) || 0;
  const txt = document.body.innerText;
  if (!/Sua comissão/.test(txt)) return "ERRO: tela sem pedidos (deslogado? url " + location.pathname + ")";
  const rows = [];
  for (const b of txt.split(/Pedido:\s*/).slice(1)) {
    const L = b.split("\n").map((s) => s.trim()).filter(Boolean);
    const id = L[0]; if (!/^\d{8,}$/.test(id)) continue;
    const status = L[1];
    const iData = L.indexOf("Data"), iCli = L.indexOf("Cliente"), iVal = L.indexOf("Valor total"), iCom = L.lastIndexOf("Sua comissão");
    if (iData < 0 || iVal < 0 || iCom < 0) continue;
    const [d, m, y] = (L[iData + 1] || "").split("/");
    rows.push({ id, status, dia: `${y}-${m}-${d}`, produto: L.slice(iCli + 2, iVal).join(" + ").slice(0, 200), valor: num(L[iVal + 1]), comissao: num(L[iCom + 1]), app: L.includes("App do Magalu") });
  }
  // Nessas lojas o Chrome não deixa a página baixar arquivo sozinha (testado 01/12): o resultado fica em window.__L
  // e é lido pelo retorno, em pedaços (window.__L.slice(0,900), slice(900,1800)...). Juntar e salvar em
  // ofertas-beta/scripts/leitor-lojas/.entrada/leitor_magalu.json. Só os últimos 45 dias (window.__TUDO = true lê tudo).
  const corte = new Date(Date.now() - 45 * 86400e3).toISOString().slice(0, 10);
  const sai = window.__TUDO ? rows : rows.filter((r) => r.dia >= corte);
  window.__L = JSON.stringify({ loja: "magalu", lido_em: new Date().toISOString(), rows: sai });
  return "magalu: " + sai.length + " linhas, " + window.__L.length + " letras em window.__L (ler em pedaços de 900)";
})()
