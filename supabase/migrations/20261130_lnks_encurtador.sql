-- 30/11: encurtador próprio lnks.app.br (amz./melii./shope./natur./magal.) volta a contar clique por grupo.
-- link_cliques ganha campanha (c) e loja (subdomínio); link_slugs liga o slug à oferta (produto mais clicado).
alter table public.link_cliques add column if not exists campanha text;
alter table public.link_cliques add column if not exists loja text;

create table if not exists public.link_slugs (
  slug text primary key,
  offer_id uuid,
  loja text,
  campanha text,
  destino text not null,
  created_at timestamptz not null default now()
);
alter table public.link_slugs enable row level security;
-- só operador lê (painel); escrita só pelo servidor (service role, que ignora RLS)
drop policy if exists link_slugs_operador_le on public.link_slugs;
create policy link_slugs_operador_le on public.link_slugs for select using (public.is_operator());
revoke all on public.link_slugs from anon;
