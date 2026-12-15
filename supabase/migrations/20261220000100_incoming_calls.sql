-- Incoming calls (12/15/26, Lucas): a page that lists the calls to the main
-- line (and the website assistant) from ElevenLabs, for whoever has Call
-- notes. The calls themselves stay in ElevenLabs and are read when the page
-- opens. This table holds only which ones staff have called back.
--
-- Undo: supabase/rollback/20261220000100_revert.sql

create table public.incoming_call_marks (
  -- The ElevenLabs conversation id ("conv_...").
  id text primary key check (id ~ '^conv_[A-Za-z0-9]{8,64}$'),
  called_back_at timestamptz not null default now(),
  called_back_by uuid not null default auth.uid() references public.profiles (id),
  called_back_by_name text not null default ''
);
comment on table public.incoming_call_marks is
  'Incoming calls marked "called back" on the Incoming calls page. One row per ElevenLabs conversation.';
alter table public.incoming_call_marks enable row level security;
create policy "incoming_call_marks: read" on public.incoming_call_marks
  for select to authenticated using ((select public.can_view('callnotes')));
create policy "incoming_call_marks: mark as self" on public.incoming_call_marks
  for insert to authenticated
  with check ((select public.can_change('callnotes')) and called_back_by = (select auth.uid()));
create policy "incoming_call_marks: unmark" on public.incoming_call_marks
  for delete to authenticated using ((select public.can_change('callnotes')));
revoke all on public.incoming_call_marks from anon;
grant select, insert, delete on public.incoming_call_marks to authenticated;
grant all on public.incoming_call_marks to service_role;
create trigger incoming_call_marks_audit after insert or update or delete on public.incoming_call_marks
  for each row execute function public.audit_row();
