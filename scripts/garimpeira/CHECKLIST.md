# Checklist da Garimpeira (Ofertas Maternas)

Bruno, 16/12/2026: "você não vai me mandar nenhum dado sem passar todo o relatório antes". Vale para todo número que eu der, em relatório, conversa ou pente fino. Sem o item marcado, o número não sai. Se uma leitura falhar, digo qual loja ficou de fora e por quê, e não fecho conclusão sem ela.

## 0. Fonte única (Bruno, 18/12: "tá foda toda hora tu mandar uma resposta diferente")

- [ ] **Todo número de venda, comissão, ticket ou média sai de `node scripts/garimpeira/levantamento.mjs`.** Nada de script avulso para comissão. Se precisar de um corte que ele não tem, acrescento NO script (com a regra escrita no cabeçalho) e só então uso.
- [ ] As definições do cabeçalho do script são fixas: faturamento = comissão sem canceladas, dia BRT, mês corrente até o corte, Amazon total = linha `manualdorec0c-20` (já inclui as `mrnof*`, nunca somar), grupos só por etiqueta.
- [ ] Bases são sempre as três do script: **equipe (mar a ago/26)**, **mesmo mês de 2025** e **últimos 28 dias**. Proibido escolher outra janela na hora (foi assim que surgiram "04 a 15/12", "11 a 24/12" e "17%" diferentes em cada resposta).
- [ ] Se um número novo contradiz um que eu já dei, digo qual estava errado e por quê antes de seguir. A página `https://claude.ai/artifact/UFwb3zU9LFwcy3FT2ZHSEV` é refeita a cada relatório (`levantamento-pagina.mjs` + publicar no mesmo link).
- [ ] **Regra do publicador: congelada até 21/12; depois, uma mudança por vez** com prazo e número de medida, medida antes da próxima (diário 🧭 18/12 ~20h).

## 1. Antes de qualquer número: as 5 leituras em dia

| Loja | De onde vem | Em dia quando |
|---|---|---|
| Mercado Livre | `affiliate_sales` (sync 8h e 14h) + funil de cliques do painel ML | leitura de hoje |
| Shopee | `affiliate_sales` (sync 8h e 14h) + portal de afiliados (cliques) | leitura de hoje |
| Amazon | `afiliado_etiquetas_diario`: total do dia = `manualdorec0c-20` (já inclui as etiquetas); grupos = `mrnof*-20` | até ontem (tarefa `amazon-vendas-sync`; Chrome do Manual conectado) |
| Natura | `affiliate_sales` source natura (tarefa `vendas-lojas-sync`) | até ontem |
| Magalu | `affiliate_sales` source magalu (painel Influenciador Magalu, loja manualdorn) | até ontem |

- [ ] Rodei a cobertura e anotei a data da última leitura de cada loja.
- [ ] Leitura atrasada: rodei a leitura antes de falar. Se não deu (login caído, Chrome fechado), o relatório começa dizendo qual loja está sem dado.
- [ ] Hoje e ontem de ML/Shopee são parciais: nunca comparar dia em aberto com dia fechado.

## 2. Todo relatório traz as 5 lojas, sempre

- [ ] Por loja: posts, cliques, vendas, comissão e **R$ por post**, contra 3 bases: média das últimas 8 semanas, mesma semana de 2025 (`ofertas_historico_comissao`) e equipe manual (jan a set/2026).
- [ ] **Loja que caiu para menos da metade da base fica em vermelho no topo**, mesmo que ninguém tenha perguntado. Foi assim que o Magalu passou de R$ 200-700 para R$ 3-12 por mês sem aviso. A Natura subiu e também não foi dito.
- [ ] **Grupos separados da conta da Day (18/12).** ML e Amazon somam a conta inteira. Para julgar o que os grupos fazem, uso só as etiquetas dos grupos: ML `asofertasmaternas` + `mrnoflnks` (até 14/12) + `mrnoffraldas`/`mrnofenxoval`/`mrnoflar`/`mrnofmae`; Amazon `mrnofmaternas-20` + as `mrnof*-20`. A `manualdorec0c-20` é o total da Amazon (bio, sites e Day = total menos `mrnof*`). A `manualmanual...` (ML) é bio, sites, Day **e os cupons do ML postados nos grupos** (visto em 20/12). Antes × depois da mudança de 16/12 já sai pronto no `levantamento.mjs`.
- [ ] Conversão da Amazon por etiqueta (clique > pedido), **dos grupos** (`mrnofmaternas-20`) contra a média do mês **sem semana de Black** (01-15/12: 13,3%): queda de mais de 1/3 = vermelho.
- [ ] Cliques do ML por semana: queda de mais de 1/3 = vermelho (dezembro: de 2.400 para 1.000).
- [ ] Nada de "pista forte" ou "parece": cada causa vem com o número que prova. Se não está provada, digo que não está.

## 3. Links: conferidos antes de postar e no pente fino

| Loja | O link tem que levar para | Marca nossa |
|---|---|---|
| Amazon | página do produto (`/dp/`) | `tag=mrnofmaternas-20` (ou a etiqueta da campanha) |
| Mercado Livre | produto (`meli.la` > `/social/manualdorecemnascido`) | `matt_word=asofertasmaternas` |
| Shopee | produto (`s.shopee.com.br`) | `mmp_pid=an_18177790005` |
| Magalu | **app** (`magazineluiza.onelink.me/589508454/...`) | loja `manualdorn` (partner/promoter) |
| Natura | produto em `minhaloja.natura.com` | `consultoria=manualdorecemnascido` |

- [ ] Abro o link e sigo o redirecionamento até o fim: precisa abrir o **produto** (não 404, não busca, não a home) e manter a marca.
- [ ] O preço do post bate com o da loja (ML e Shopee já conferem no envio; a Amazon passa pelo Amazon Refresh).
- [ ] Toda vez que um formato de link muda (como lnks em 14/12 e Magalu em 16/12), confiro **a comissão daquela loja nos 7 dias seguintes**.

## 4. Produto: cortar ou substituir

- [ ] Produto postado 3 vezes ou mais em 14 dias sem nenhuma venda (ML e Shopee pela venda; Amazon pelo produto do mês) sai, e entra o campeão da mesma família no lugar.
- [ ] Família ou faixa de preço com R$ por post abaixo da metade da base por 2 semanas: teto ou corte, **sempre com o substituto dito junto**.
- [ ] Muitos cliques e nenhuma venda (5 ou mais): olhar preço e loja antes de postar de novo.
- [ ] Amazon acima de R$ 200 só se for fralda (desde setembro, nada acima de R$ 200 vendeu na Amazon).

## 5. Formato e horário (jeito da equipe, desde 16/12)

- [ ] Posts das 8h às 18h.
- [ ] Texto por loja igual ao da equipe (`buildMaternityCaption`): sem ✅ fixo, sem linha colorida da loja e sem aviso no fim. Amazon com "programe e poupe" em fralda e lenço; Natura com cupom; Magalu com "Retire na loja".
- [ ] `node scripts/garimpeira/pente.mjs --horas 2` sem alerta.

## 6. Mudança de regra

- [ ] Uma mudança por vez, com o número de antes anotado no 🧭 do diário e na `linha-do-tempo.json`.
- [ ] Data para medir já marcada. Se ficar abaixo da base por 2 dias seguidos, desfaço no mesmo dia e aviso o Bruno.
- [ ] Mudança que mexe em decisão registrada: mostro a decisão anterior com a data antes de fazer.
