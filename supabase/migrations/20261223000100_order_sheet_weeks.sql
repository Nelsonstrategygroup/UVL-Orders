-- Kathy's Order Sheets (12/15/26, Lucas): a shorter order sheet that lists
-- only what a location ordered in the last N packing weeks. N is a setting
-- (Setup > Order sheets), 12 to start. Read-only feature otherwise: nothing
-- else reads this column, and the full order sheets are unchanged.
--
-- Additive only: one column on app_settings, which already has RLS (read:
-- active users; update: admins) and the audit trigger.
-- Undo: supabase/rollback/20261223000100_revert.sql

alter table public.app_settings
  add column order_sheet_weeks integer not null default 12 check (order_sheet_weeks between 1 and 26);
comment on column public.app_settings.order_sheet_weeks is
  'Kathy''s Order Sheets list products a location ordered in this many packing weeks before the week printed (1 to 26; the app loads 26 weeks of past orders).';
