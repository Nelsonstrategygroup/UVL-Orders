-- Undo 20261222000100_incoming_calls_hide.sql: hidden calls show again and the
-- list of numbers to hide is dropped. The calls themselves are in ElevenLabs.
drop table if exists public.incoming_call_skip_numbers;
drop table if exists public.incoming_call_hidden;
