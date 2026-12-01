-- 01/12 (Bruno: "crie o leitor de tudo"): affiliate_sales passa a guardar Magalu (Influenciador Magalu), Natura/Avon
-- (Minha Loja da consultoria) e Awin (API oficial). Só muda a lista de lojas aceitas; RLS e permissões iguais.
alter table public.affiliate_sales drop constraint if exists affiliate_sales_source_check;
alter table public.affiliate_sales add constraint affiliate_sales_source_check check (source in ('ml','amazon','shopee','magalu','natura','awin'));
