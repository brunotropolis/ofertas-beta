-- 01/12 (Tio Patinhas, Bruno: "quero os dados corretos de venda... por produtos vendidos nos dias e % de cancelamentos").
-- Venda por PRODUTO por DIA das lojas que entregam isso agregado (Amazon: tabela do relatório de Associados,
-- agrupada por produto do link, com enviados e devolvidos). ML e Shopee já têm grão por venda em affiliate_sales.
-- Escrita só pelo servidor (service role ignora RLS). Leitura só operador/admin.
create table if not exists public.vendas_produto_dia (
  fonte text not null,                     -- amazon | (futuro: magalu, natura, awin)
  loja text not null,                      -- conta/ID da loja (manualdorec0c-20, buscadorgeek-20...)
  projeto text not null default 'maternas',-- maternas | geek | lar | mae
  dia date not null,
  produto_id text not null,                -- ASIN / sku
  titulo text,
  categoria text,
  cliques int not null default 0,
  pedidos int not null default 0,          -- itens pedidos no dia
  enviados int not null default 0,
  devolvidos int not null default 0,
  receita_pedida numeric not null default 0,
  comissao numeric not null default 0,     -- ganhos do dia (já descontada a devolução)
  comissao_devolvida numeric not null default 0,
  coletado_em timestamptz not null default now(),
  primary key (fonte, loja, dia, produto_id)
);
create index if not exists vendas_produto_dia_dia on public.vendas_produto_dia (dia desc);
alter table public.vendas_produto_dia enable row level security;
drop policy if exists vendas_produto_dia_operador_le on public.vendas_produto_dia;
create policy vendas_produto_dia_operador_le on public.vendas_produto_dia for select using (public.is_operator());
revoke all on public.vendas_produto_dia from anon, public;
grant select on public.vendas_produto_dia to authenticated;
