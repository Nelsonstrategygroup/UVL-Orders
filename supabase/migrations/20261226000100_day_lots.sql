-- The day's lot (Lucas, 12/21/26): Packing asks for Mohawk's lot once at the
-- start of a packing day, and every fresh box that day uses it, whatever the
-- product. Freezer boxes keep their own lot. SPEC 11.4.
--
-- One row each time the day's lot is set or changed. Rows are only added, so
-- the table is its own log: who, when, the old lot and the new one. The day's
-- lot is the row set last. The id is made on the phone, so a retry after the
-- signal drops saves it once.

create table public.day_lots (
  id uuid primary key default gen_random_uuid(),
  -- The packing day, in Pacific time.
  day date not null,
  lot text not null check (lot ~ '^[0-9]{6}$'),
  -- The lot it replaced; blank the first time that day.
  old_lot text check (old_lot ~ '^[0-9]{6}$'),
  set_by uuid default auth.uid() references public.profiles (id),
  -- When it was set on the phone, which may be before it uploaded.
  set_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index day_lots_day_idx on public.day_lots (day, set_at desc);
comment on table public.day_lots is
  'The lot for a packing day, one row each time it is set or changed (who, when, old, new). The latest set_at is the day''s lot. Fresh boxes packed that day use it (lib/scan/dayLot.ts).';

-- Who set it is always the person signed in, and the old lot is what was on
-- file, not what a phone with no signal thought. A phone clock that runs ahead
-- can't hold off later changes.
create function public.day_lot_before()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.set_by := coalesce(auth.uid(), new.set_by);
  new.set_at := least(coalesce(new.set_at, now()), now());
  new.old_lot := (
    select d.lot from public.day_lots d
    where d.day = new.day and d.set_at <= new.set_at and d.id <> new.id
    order by d.set_at desc, d.created_at desc limit 1
  );
  return new;
end $$;
create trigger day_lots_before before insert on public.day_lots
  for each row execute function public.day_lot_before();

-- When the day's lot changes, the lots remembered that day for each barcode
-- follow it (Add to freezer and freezer counts fill in from them). Only ones
-- that had the old lot. Boxes already packed keep the lot they were saved with.
create function public.day_lot_after()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.old_lot is not null and new.old_lot <> new.lot
     and not exists (select 1 from public.day_lots d where d.day = new.day and d.id <> new.id and d.set_at > new.set_at) then
    perform set_config('uvl.source', 'the day''s lot changed (Scan boxes)', true);
    update public.lots set lot = new.lot where pack_date = new.day and lot = new.old_lot;
  end if;
  return null;
end $$;
create trigger day_lots_after after insert on public.day_lots
  for each row execute function public.day_lot_after();
create trigger day_lots_audit after insert or update or delete on public.day_lots
  for each row execute function public.audit_row();
revoke all on function public.day_lot_before() from public, anon, authenticated;
revoke all on function public.day_lot_after() from public, anon, authenticated;

alter table public.day_lots enable row level security;
-- Read: as lots. Add: a packer. Nobody changes or removes a row: it's the log.
create policy "day_lots: read" on public.day_lots for select to authenticated
  using ((select public.can_view_any(array['packing', 'setup', 'freezer', 'downloads'])));
create policy "day_lots: add" on public.day_lots for insert to authenticated
  with check ((select public.can_change('packing')));
revoke all on public.day_lots from anon, authenticated;
grant select, insert on public.day_lots to authenticated;
grant all on public.day_lots to service_role;
alter publication supabase_realtime add table public.day_lots;
