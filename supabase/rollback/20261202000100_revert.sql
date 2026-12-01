-- Undoes 20261202000100_label_categories.sql. Box labels print by product
-- group again; the categories and each product's place are lost.

drop trigger if exists products_label_guard on public.products;
drop function if exists public.products_label_guard();
alter table public.products drop column if exists label_category_id, drop column if exists label_sort;
drop table if exists public.label_categories;
