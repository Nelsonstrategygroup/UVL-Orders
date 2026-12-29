-- Undoes 20261230000300_pnl_checked_items.sql. The record of what was checked
-- is lost: export the table first (Reports > Export all data).

drop table if exists public.pnl_checked_items;
drop function if exists public.pnl_checked_items_stamp();
