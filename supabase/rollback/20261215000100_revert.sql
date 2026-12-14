-- Undo 20261215000100_voice_staff_access.sql: staff phone PINs, voice
-- sessions and the voice logs are dropped (every PIN must be set again).

drop trigger if exists profiles_voice on public.profiles;
drop function if exists voice_private.profile_changed();
drop function if exists public.staff_voice_status();
drop function if exists public.voice_session_user(text, text);
drop function if exists public.voice_open_session(uuid, text, text, text, int);
drop function if exists public.voice_set_mobile(uuid, text, uuid);
drop function if exists public.voice_set_pin(uuid, text, uuid);
drop function if exists public.voice_pin_hashes();
drop table if exists public.voice_calls;
drop table if exists public.voice_unlocks;
drop table if exists public.voice_pin_attempts;
drop schema if exists voice_private cascade;
