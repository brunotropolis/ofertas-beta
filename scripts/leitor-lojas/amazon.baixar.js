// PARTE 2 da Amazon: rodar ~60 s depois do amazon.page.js. Se devolver "ainda lendo", esperar 20 s e rodar de novo.
(() => {
  const A = window.__AMZ; if (!A) return "ERRO: rode antes o amazon.page.js";
  if (!A.fim) return "ainda lendo (" + A.chamadas + " chamadas)";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(A)], { type: "application/json" }));
  a.download = "leitor_amazon.json"; document.body.appendChild(a); a.click(); a.remove();
  return "amazon: " + Object.entries(A.meses).map(([m, x]) => m + " " + x.dias.length + " dias, " + x.produtos.length + " produtos").join(" | ") + " | campanhas " + A.tags.length + " linhas | chamadas " + A.chamadas + " | erros: " + (A.erros.join("; ") || "nenhum");
})()
