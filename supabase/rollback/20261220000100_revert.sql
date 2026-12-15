-- Undo 20261220000100_incoming_calls.sql: the "called back" marks are dropped.
-- The calls themselves are in ElevenLabs and are not touched.
drop table if exists public.incoming_call_marks;
