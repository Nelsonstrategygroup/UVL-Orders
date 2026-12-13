-- Undo 20261214000100_freezer_pulls.sql: the saved freezer pulls and the
-- "used a newer box" column are dropped (labels go back to the oldest boxes
-- worked out fresh on each screen).

drop function if exists public.record_freezer_skip(uuid, uuid);
drop function if exists public.save_freezer_pulls(date, jsonb);
drop function if exists public.freezer_pulls_for_week(date);
alter table public.packing_weights drop column if exists freezer_skipped_box_id;
drop table if exists public.freezer_pulls;
