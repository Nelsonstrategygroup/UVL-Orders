-- Undoes 20261201000100_freezer_reprice.sql. Values already re-priced stay as
-- they are (they're what the rule says); boxes simply stop following later
-- price changes again.

drop trigger if exists prices_reprice_freezer on public.prices;
drop trigger if exists freezer_value_rates_reprice on public.freezer_value_rates;
drop trigger if exists pnl_closed_weeks_reprice_freezer on public.pnl_closed_weeks;
drop function if exists public.prices_reprice_freezer();
drop function if exists public.freezer_rates_reprice();
drop function if exists public.pnl_reopen_reprice_freezer();
drop function if exists public.reprice_freezer_boxes(date, text);
