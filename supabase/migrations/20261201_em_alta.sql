-- 01/12: aba "Em alta" nas campanhas (Bruno: ver o que as pessoas andam buscando por segmento e puxar a oferta certa).
-- Fontes coletadas todo dia: Mercado Livre (tendências), Amazon (mais vendidos + em alta), Shopee (mais vendidos por
-- palavra), Google Trends (buscas em ascensão + em alta agora). A aba só SUGERE: o Bruno escolhe o que vai pra fila.
-- Escrita só pelo servidor (service role ignora RLS). Leitura só operador/admin.

create table if not exists public.em_alta (
  id uuid primary key default gen_random_uuid(),
  perfil text not null,                    -- slug do perfil (ofertas-maternas, ofertas-lar, ofertas-mae, buscador-geek)
  dia date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  fonte text not null check (fonte in ('ml', 'amazon', 'shopee', 'google')),
  lista text not null,                     -- mais_vendidos | em_alta | tendencia | subindo | agora
  tipo text not null check (tipo in ('termo', 'produto')),
  chave text not null,                     -- dedup do dia (asin, item, termo normalizado)
  posicao int,
  termo text,
  titulo text,
  plataforma text,                         -- loja da oferta sugerida (amazon | shopee | ml)
  url text,
  afiliado_url text,
  imagem text,
  preco numeric,
  preco_de numeric,
  variacao text,                           -- "+350%", "Repentino", "+12 posições"
  vendidos int,
  nota numeric,
  subindo_google boolean not null default false,
  score numeric not null default 0,
  extra jsonb,
  offer_id uuid,
  na_fila_em timestamptz,
  coletado_em timestamptz not null default now(),
  unique (perfil, dia, fonte, lista, chave)
);
create index if not exists em_alta_perfil_dia on public.em_alta (perfil, dia desc);

create table if not exists public.em_alta_status (
  perfil text not null,
  fonte text not null,
  ok boolean not null,
  itens int not null default 0,
  erro text,
  rodou_em timestamptz not null default now(),
  primary key (perfil, fonte)
);

alter table public.em_alta enable row level security;
alter table public.em_alta_status enable row level security;
drop policy if exists em_alta_operador_le on public.em_alta;
create policy em_alta_operador_le on public.em_alta for select using (public.is_operator());
drop policy if exists em_alta_status_operador_le on public.em_alta_status;
create policy em_alta_status_operador_le on public.em_alta_status for select using (public.is_operator());
revoke all on public.em_alta from anon, public;
revoke all on public.em_alta_status from anon, public;
grant select on public.em_alta to authenticated;
grant select on public.em_alta_status to authenticated;
