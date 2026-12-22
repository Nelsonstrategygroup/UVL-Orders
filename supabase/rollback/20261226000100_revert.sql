-- Undoes 20261226000100_day_lots.sql. Boxes keep the lots they were saved
-- with; only the record of each day's lot goes. Export it first if it's needed.

drop table public.day_lots;
drop function public.day_lot_before();
drop function public.day_lot_after();
