// Rodar na página https://associados.amazon.com.br/p/reporting/earnings (Chrome do Manual, logado nos Associados).
// PARTE 1 (este arquivo): dispara a leitura e devolve "iniciado". Esperar ~60 s e rodar a PARTE 2 (amazon.baixar.js).
// Lê pela tabela da própria página (mesmo endereço que ela usa): por DIA, por CAMPANHA por dia (últimos 4 dias) e por
// PRODUTO DO LINK no mês. No máximo ~12 chamadas, com 3,5 s entre elas (em 01/12, 75 chamadas seguidas travaram a conta).
(() => {
  const LOJA = "manualdorec0c-20";
  const brt = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);
  const hoje = brt(Date.now()), ontem = brt(Date.now() - 86400e3);
  const meses = [ontem.slice(0, 7)];
  if (+hoje.slice(8) <= 5 && hoje.slice(0, 7) === ontem.slice(0, 7)) { const d = new Date(Date.parse(hoje.slice(0, 7) + "-01T12:00:00Z") - 86400e3); meses.push(d.toISOString().slice(0, 7)); }
  const fimDoMes = (m) => { const [y, mm] = m.split("-").map(Number); const u = new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10); return u < ontem ? u : ontem; };
  // 07/12: a página às vezes abre na loja 04-20 (Dayane) e a tabela devolve a loja da TELA, não a do storeId pedido.
  // Em 03/12 e 07/12 isso gravou dado da 04-20 como 0c-20. Agora só lê se a tela estiver na loja certa.
  const picker = document.getElementById("menu-tab-store-id-picker");
  if (!picker) return "ERRO: não achei o seletor de loja (menu-tab-store-id-picker). Título: " + document.title;
  if (picker.value !== LOJA) return "ERRO: a página está na loja " + picker.value + ". Trocar o seletor do topo pra " + LOJA + " (a página recarrega) e rodar de novo.";
  window.__AMZ = { loja: LOJA, loja_tela: picker.value, lido_em: new Date().toISOString(), ontem, meses: {}, tags: [], erros: [], fim: false, chamadas: 0 };
  window.__HV = {};
  const sh = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { window.__HV[k] = v; return sh.apply(this, arguments); };
  const sel = document.getElementById("ac-report-overview-tbl-rowlimit");
  if (!sel) return "ERRO: tela de relatório não carregou (deslogado ou tela de servidor ocupado). Título: " + document.title;
  sel.value = sel.value === "50" ? "25" : "50"; sel.dispatchEvent(new Event("change", { bubbles: true }));
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const q = async (ini, fim, grupo, colunas, skip = 0) => {
    const p = new URLSearchParams();
    const o = { type: "overview", start_date: ini, end_date: fim, tag_id: "all", order: "desc", device_type: "all", last_accessed_row_index: String(skip), group_by: grupo, columns: colunas, tag_value: "", storeId: LOJA, locale: "BR", skip: String(skip), next_token: "", sort: "total_ordered_items", limit: "100" };
    for (const k in o) p.append("query[" + k + "]", o[k]);
    p.append("store_id", LOJA);
    await espera(3500); window.__AMZ.chamadas++;
    const r = await fetch("/reporting/table?" + p, { headers: window.__HV, credentials: "include" });
    const t = await r.text();
    try { return JSON.parse(t); } catch (e) { window.__AMZ.erros.push(grupo + " " + ini + ": resposta não é dado (" + t.length + " letras) — parar"); return null; }
  };
  (async () => {
    for (let i = 0; i < 20 && !window.__HV.Authorization; i++) await espera(500);
    if (!window.__HV.Authorization) { window.__AMZ.erros.push("sem cabeçalho da página"); window.__AMZ.fim = true; return; }
    for (const m of meses) {
      const ini = m + "-01", fim = fimDoMes(m);
      const M = (window.__AMZ.meses[m] = { ini, fim, dias: [], produtos: [], totalProdutos: null });
      const d = await q(ini, fim, "day", "day,clicks,total_ordered_items,total_ordered_revenue,shipped_items,returned_items,returned_earnings,total_earnings");
      if (!d) break; M.dias = d.records || [];
      for (let skip = 0; skip < 400; skip += 100) {
        const j = await q(ini, fim, "linked_product", "linked_product,linked_product_title,clicks,total_ordered_items,total_ordered_revenue,shipped_items,returned_items,shipped_earnings,returned_earnings,total_earnings", skip);
        if (!j) break; M.totalProdutos = j.total && j.total.records;
        for (const r of j.records || []) M.produtos.push([r.linked_product, r.linked_product_title || r.creative_asin_title, r.creative_asin_gl_product_group_name, r.clicks, r.total_ordered_items, r.total_ordered_revenue, r.shipped_items, r.returned_items, r.shipped_earnings, r.returned_earnings, r.total_earnings]);
        if (!(j.records || []).length || skip + 100 >= (M.totalProdutos || 0)) break;
      }
    }
    for (let k = 4; k >= 1 && !window.__AMZ.erros.length; k--) {
      const dia = brt(Date.now() - k * 86400e3);
      const t = await q(dia, dia, "tag_id", "tag_id,clicks,total_ordered_items,total_earnings");
      if (!t) break;
      for (const r of t.records || []) window.__AMZ.tags.push([dia, r.tracking_id || r.tag_id, r.clicks, r.total_ordered_items, r.total_earnings]);
    }
    window.__AMZ.fim = true;
  })();
  return "iniciado: meses " + meses.join(", ") + " até " + ontem;
})()
