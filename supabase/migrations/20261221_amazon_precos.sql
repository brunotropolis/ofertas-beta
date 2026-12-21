-- 21/12 (Bruno: "vamos alimentando e criando o nosso sistema por trás"): histórico de preço da Amazon,
-- comum e com recorrência (programe e poupe), dos produtos de mãe que já venderam. Só guarda; não posta nada.
-- Escrita só pelo servidor (service role). Leitura só operador/admin.
create table if not exists public.amazon_vigia (
  asin text primary key check (asin ~ '^[A-Z0-9]{10}$'),
  titulo text,
  familia text,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
create table if not exists public.amazon_precos (
  asin text not null references public.amazon_vigia(asin) on delete cascade,
  lido_em timestamptz not null,
  em_estoque boolean not null default false,
  comum numeric,          -- preço da página
  recorrencia numeric,    -- preço final na 1ª entrega do programe e poupe (null = não tem)
  de numeric,             -- preço "De:" da Amazon
  recorrencia_unidade numeric,
  vendedor text,
  oferta_fim timestamptz,
  primary key (asin, lido_em)
);
create index if not exists amazon_precos_lido on public.amazon_precos (lido_em desc);
alter table public.amazon_vigia enable row level security;
alter table public.amazon_precos enable row level security;
drop policy if exists amazon_vigia_operador_le on public.amazon_vigia;
create policy amazon_vigia_operador_le on public.amazon_vigia for select using (public.is_operator());
drop policy if exists amazon_precos_operador_le on public.amazon_precos;
create policy amazon_precos_operador_le on public.amazon_precos for select using (public.is_operator());
revoke all on public.amazon_vigia, public.amazon_precos from anon, public, authenticated;
grant select on public.amazon_vigia, public.amazon_precos to authenticated;
grant all on public.amazon_vigia, public.amazon_precos to service_role;
notify pgrst, 'reload schema';
