-- Undo 20261222000100_order_sheet_weeks.sql: Kathy's Order Sheets go back to
-- the app's default of 12 weeks.
alter table public.app_settings drop column if exists order_sheet_weeks;
