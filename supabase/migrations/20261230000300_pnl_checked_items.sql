-- "What's missing" (Lucas, 12/28/26; SPEC 23): the things on the report that
-- can't clear themselves, marked "Checked, this is right" by a person, with
-- who and when.
--
-- * item_key says exactly what was checked, with its amounts, so if an amount
--   changes later the item comes back to be checked again.
-- * label is what the report said, in words.
-- * Nothing is deleted: Undo sets undone_at, and the row stays.
--
-- Open to exactly who can see P&L Trends (can_view_pl_trends()).
-- Changes no order, invoice, price, cost or P&L number.
-- Foreign keys: none (checked_by is a plain id, as on pl_notes).
-- Undo: supabase/rollback/20261230000300_revert.sql

create table public.pnl_checked_items (
  id uuid primary key default gen_random_uuid(),
  item_key text not null check (btrim(item_key) <> '' and length(item_key) <= 500),
  label text not null check (btrim(label) <> ''),
  checked_by uuid,
  checked_by_name text not null default '',
  checked_at timestamptz not null default now(),
  undone_by_name text,
  undone_at timestamptz
);
comment on table public.pnl_checked_items is
  'Items on the What''s missing report marked "Checked, this is right": who and when. Undo sets undone_at; rows are never deleted.';
-- One live check per item.
create unique index pnl_checked_items_live on public.pnl_checked_items (item_key) where undone_at is null;

-- Who and when come from the login, never from the browser. The only change
-- allowed afterward is Undo, once.
create or replace function public.pnl_checked_items_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := coalesce((select display_name from public.profiles where id = auth.uid()), 'Back end');
begin
  if tg_op = 'INSERT' then
    new.checked_by := auth.uid();
    new.checked_by_name := v_name;
    new.checked_at := now();
    new.undone_by_name := null;
    new.undone_at := null;
    return new;
  end if;
  if old.undone_at is not null then
    raise exception 'This was already undone.';
  end if;
  if new.undone_at is null then
    raise exception 'A checked item can only be undone.';
  end if;
  new := old;
  new.undone_by_name := v_name;
  new.undone_at := now();
  return new;
end;
$$;
revoke execute on function public.pnl_checked_items_stamp() from public, anon, authenticated;
create trigger pnl_checked_items_stamp before insert or update on public.pnl_checked_items
  for each row execute function public.pnl_checked_items_stamp();
create trigger pnl_checked_items_audit after insert or update or delete on public.pnl_checked_items
  for each row execute function public.audit_row();

alter table public.pnl_checked_items enable row level security;
create policy "pnl_checked_items: trends read" on public.pnl_checked_items for select to authenticated
  using ((select public.can_view_pl_trends()));
create policy "pnl_checked_items: trends add" on public.pnl_checked_items for insert to authenticated
  with check ((select public.can_view_pl_trends()));
create policy "pnl_checked_items: trends undo" on public.pnl_checked_items for update to authenticated
  using ((select public.can_view_pl_trends()))
  with check ((select public.can_view_pl_trends()));
-- No delete policy: rows are kept.
revoke all on public.pnl_checked_items from anon, authenticated;
grant select, insert, update on public.pnl_checked_items to authenticated;
grant all on public.pnl_checked_items to service_role;
