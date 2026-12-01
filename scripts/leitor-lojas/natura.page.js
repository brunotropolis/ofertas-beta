// Rodar na página https://consultoria.natura.com.br/webfv/social/my-sales (Chrome do Manual, logado na consultoria).
// Lê as vendas da Minha Loja (filtro padrão: últimos 30 dias), SEM nome de cliente, e baixa leitor_natura.json.
(() => {
  const num = (s) => parseFloat(String(s || "").replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3})/g, "").replace(",", ".")) || 0;
  const L = (document.querySelector("main") || document.body).innerText.split("\n").map((s) => s.trim()).filter(Boolean);
  if (!L.some((x) => /minhas vendas/i.test(x))) return "ERRO: não é a tela Minhas Vendas (deslogado? url " + location.pathname + ")";
  const rows = [];
  L.forEach((x, i) => {
    if (!/^#\d{6,}$/.test(x)) return;
    const [d, m, y] = (L[i + 1] || "").split("/");
    rows.push({ id: x.slice(1), status: L[i - 3], marca: L[i - 2], origem: L[i - 1], dia: `${y}-${m}-${d}`, valor: num(L[i + 3]), comissao: num(L[i + 4]) });
  });
  // Nessas lojas o Chrome não deixa a página baixar arquivo sozinha (testado 01/12): o resultado fica em window.__L
  // e é lido pelo retorno, em pedaços (window.__L.slice(0,900), slice(900,1800)...). Juntar e salvar em
  // ofertas-beta/scripts/leitor-lojas/.entrada/leitor_natura.json. Só os últimos 45 dias (window.__TUDO = true lê tudo).
  const corte = new Date(Date.now() - 45 * 86400e3).toISOString().slice(0, 10);
  const sai = window.__TUDO ? rows : rows.filter((r) => r.dia >= corte);
  window.__L = JSON.stringify({ loja: "natura", lido_em: new Date().toISOString(), rows: sai });
  return "natura: " + sai.length + " linhas, " + window.__L.length + " letras em window.__L (ler em pedaços de 900)";
})()
