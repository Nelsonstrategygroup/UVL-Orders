-- Incoming calls: hiding calls that don't matter (12/15/26, Lucas). Staff
-- hide a call (tests, wrong numbers, sales pitches) and it moves to a closed
-- "Hidden calls" list, where it can be put back. Admins keep a list of
-- numbers whose calls are always hidden (staff phones used for testing).
--
-- Undo: supabase/rollback/20261222000100_revert.sql

create table public.incoming_call_hidden (
  -- The ElevenLabs conversation id ("conv_...").
  id text primary key check (id ~ '^conv_[A-Za-z0-9]{8,64}$'),
  hidden_at timestamptz not null default now(),
  -- Null when the app hid it (the test calls cleared on 12/15/26).
  hidden_by uuid default auth.uid() references public.profiles (id),
  hidden_by_name text not null default ''
);
comment on table public.incoming_call_hidden is
  'Incoming calls hidden on the Incoming calls page. One row per ElevenLabs conversation.';
alter table public.incoming_call_hidden enable row level security;
create policy "incoming_call_hidden: read" on public.incoming_call_hidden
  for select to authenticated using ((select public.can_view('callnotes')));
create policy "incoming_call_hidden: hide as self" on public.incoming_call_hidden
  for insert to authenticated
  with check ((select public.can_change('callnotes')) and hidden_by = (select auth.uid()));
create policy "incoming_call_hidden: unhide" on public.incoming_call_hidden
  for delete to authenticated using ((select public.can_change('callnotes')));
revoke all on public.incoming_call_hidden from anon;
grant select, insert, delete on public.incoming_call_hidden to authenticated;
grant all on public.incoming_call_hidden to service_role;
create trigger incoming_call_hidden_audit after insert or update or delete on public.incoming_call_hidden
  for each row execute function public.audit_row();

create table public.incoming_call_skip_numbers (
  -- Ten digits, area code first ("5415550100").
  id text primary key check (id ~ '^[0-9]{10}$'),
  note text not null default '' check (length(note) <= 80),
  added_at timestamptz not null default now(),
  added_by uuid default auth.uid() references public.profiles (id)
);
comment on table public.incoming_call_skip_numbers is
  'Phone numbers whose calls the Incoming calls page always hides (staff phones). Admins change it.';
alter table public.incoming_call_skip_numbers enable row level security;
create policy "incoming_call_skip_numbers: read" on public.incoming_call_skip_numbers
  for select to authenticated using ((select public.can_view('callnotes')));
create policy "incoming_call_skip_numbers: admins change" on public.incoming_call_skip_numbers
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.incoming_call_skip_numbers from anon;
grant select, insert, update, delete on public.incoming_call_skip_numbers to authenticated;
grant all on public.incoming_call_skip_numbers to service_role;
create trigger incoming_call_skip_numbers_audit after insert or update or delete on public.incoming_call_skip_numbers
  for each row execute function public.audit_row();
