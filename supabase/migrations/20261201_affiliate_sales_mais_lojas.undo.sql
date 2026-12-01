-- desfaz 20261201_affiliate_sales_mais_lojas.sql (apaga as linhas das lojas novas antes de voltar a regra)
delete from public.affiliate_sales where source in ('magalu','natura','awin');
alter table public.affiliate_sales drop constraint if exists affiliate_sales_source_check;
alter table public.affiliate_sales add constraint affiliate_sales_source_check check (source in ('ml','amazon','shopee'));
