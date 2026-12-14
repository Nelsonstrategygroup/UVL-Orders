-- Undo 20261216000100_voice_order_drafts.sql: voice drafts, notes for Kathy,
-- spoken product names and the "check with Kathy" customer setting are dropped.
-- Approved drafts are already ordinary orders and stay.

drop function if exists public.set_voice_flag_done(uuid, boolean);
drop function if exists public.reject_voice_draft(uuid, text);
drop function if exists public.approve_voice_draft(uuid, boolean);
drop function if exists public.voice_add_flag(date, uuid, text, uuid, text, text);
drop function if exists public.voice_save_draft(date, uuid, jsonb, text, uuid, text, text);
drop function if exists public.voice_perm(uuid, text);
drop table if exists public.voice_flags;
drop table if exists public.voice_drafts;
alter table public.customers drop column if exists voice_check;
drop table if exists public.product_aliases;
