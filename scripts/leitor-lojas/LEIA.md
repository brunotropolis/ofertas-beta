# Leitor de vendas de todas as lojas (Ofertas Maternas)

Criado em 01/12/2026 (Bruno: "crie o leitor de tudo e que funcione as leituras de dados").

## Quem lê o quê

| Loja | Como | Onde roda | Depende de |
|---|---|---|---|
| Mercado Livre | robô n8n `u7mXbLuEiORUBt8q` (8h e 14h), 90 dias, trava de conta | servidor | sessão do ML (extensão ou cofre) |
| Shopee | robô n8n `SCetOAuDJCX3rNSz` (8h15 e 14h15), API oficial | servidor | nada |
| Awin | `gravar.mjs` (API oficial, `AWIN_TOKEN`) | tarefa diária no PC | nada |
| Amazon | `amazon.page.js` + `amazon.baixar.js` + `gravar.mjs` | tarefa diária no PC | Chrome do Manual logado nos Associados |
| Magalu | `magalu.page.js` + `gravar.mjs` | tarefa diária no PC | Chrome do Manual logado como influenciador |
| Natura / Avon | `natura.page.js` + `gravar.mjs` | tarefa diária no PC | Chrome do Manual logado na consultoria |

Amazon, Magalu e Natura não têm API de comissão: só dá pra ler pela tela logada. Por isso existem a tarefa diária
`vendas-lojas-sync` e o vigia (`OFERTAS | Vigia Desempenho`), que avisa no WhatsApp quando uma loja fica sem leitura.

## Passo a passo (é o que a tarefa diária faz)

Chrome: SEMPRE o perfil **manualdorecemnascido** (`d4a464ef-f00f-41a0-ab85-ec0261df98ff`). O navegador "em uso" troca
sozinho quando outra sessão usa o Chrome: chamar `select_browser` logo antes de cada lote de ações e conferir a aba.

1. **Amazon:** abrir `https://associados.amazon.com.br/p/reporting/earnings`. Rodar o conteúdo de `amazon.page.js`
   pelo `javascript_tool` (devolve "iniciado"). Esperar 60 s. Rodar `amazon.baixar.js` (se "ainda lendo", esperar 20 s e
   repetir). O arquivo `leitor_amazon.json` cai na pasta Downloads. Tela "Server Busy" ou login = PARAR a Amazon, não
   clicar pra passar, seguir com as outras lojas.
2. **Magalu:** abrir `https://www.magazinevoce.com.br/admin/minhas-vendas/ultimas-vendas`, esperar 7 s, rodar
   `magalu.page.js`. O resultado fica em `window.__L`: ler em pedaços de 900 letras (`window.__L.slice(0,900)`,
   `slice(900,1800)`...), juntar e salvar em `scripts/leitor-lojas/.entrada/leitor_magalu.json`.
3. **Natura:** abrir `https://consultoria.natura.com.br/webfv/social/my-sales`, esperar 9 s, rodar `natura.page.js`,
   ler `window.__L` do mesmo jeito e salvar em `.entrada/leitor_natura.json`.
4. **Gravar:** `cd /d/CLAUDE/ofertas-beta && node scripts/leitor-lojas/gravar.mjs` (lê os 3 arquivos, grava no banco,
   lê a Awin pela API). Conferir os totais impressos com os da tela.
5. Loja que pediu login: não digitar senha. Deixar a aba na tela de login e dizer qual loja ficou sem leitura.

## Onde o dado fica

- `affiliate_sales`: `source` = ml, shopee, amazon (produto do link × mês), magalu, natura, awin.
- `afiliado_etiquetas_diario`: Amazon por dia (`manualdorec0c-20`) e por campanha (`mrnof*-20`); ML por etiqueta; marca de
  leitura da Awin.
- Nenhum nome de cliente é gravado.

## Limites conhecidos

- Amazon esconde produto de baixo volume: no mês ~2/3 da comissão aparece por produto, o resto vai em "Outros".
- Amazon trava (tela "Server Busy") com muitas chamadas seguidas: o leitor faz ~7 a 12, com 3,5 s entre elas.
- Magalu e Natura não deixam a página baixar arquivo: por isso o retorno em pedaços.
- Magalu mostra as últimas vendas (em 01/12 ia até 12/09); Natura mostra os últimos 30 dias.
