-- Freezer income by pack date (Lucas, 12/8/26). SPEC 17.9.
--
-- A box added to the freezer counts as freezer income when it's from this
-- week's lambs: its pack date is in the order week it goes into the freezer.
-- Existing product being recorded doesn't (it's freezer stock already).
--   - Added manually or Put away outside packing, packed the same order week: counts.
--   - Packed in an earlier week: doesn't.
--   - No pack date: Put away counts (the person said it's this week's); Added
--     manually doesn't (no way to tell).
--   - Found in freezer, Other, a freezer count: never. Never in a closed week.
-- Packing leftovers always count, as before. An admin's own choice stands
-- (Add to freezer works the same rule out for them: lib/calc/freezer.ts
-- countsByDefault). Boxes already in the freezer don't change.
--
-- No new tables, columns or foreign keys. Undo: supabase/rollback/20261209000200_revert.sql

create or replace function public.freezer_boxes_before()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.qty_left := new.qty;
    if new.source <> 'packing' or new.week_id is null then
      new.week_id := public.order_week(new.added_on);
    end if;
    if new.source = 'packing' then
      new.counts_as_income := true;
    elsif not public.is_admin() then
      new.counts_as_income := new.source in ('manual', 'scan')
        and not public.week_is_closed(new.week_id)
        and case
          when new.reason not in ('added_manually', 'put_away') then false
          when new.pack_date is null then new.reason = 'put_away'
          else public.order_week(new.pack_date) = new.week_id
        end;
    elsif public.week_is_closed(new.week_id) then
      -- A closed week's P&L can't take a new box (an admin's tick too).
      new.counts_as_income := false;
    end if;
  else
    if new.added_on is distinct from old.added_on and new.source <> 'packing' then
      new.week_id := public.order_week(new.added_on);
    end if;
    if new.counts_as_income is distinct from old.counts_as_income and not public.is_admin()
      and coalesce(current_setting('uvl.freezer_sync', true), '') <> 'on' then
      raise exception 'Only an admin can change whether this counts as freezer income.' using errcode = '42501';
    end if;
    if new.qty is distinct from old.qty then
      new.qty_left := new.qty - coalesce((select sum(t.qty) from public.freezer_takes t where t.box_id = new.id), 0);
      if new.qty_left < 0 then
        raise exception 'More has been taken out of this box than that.';
      end if;
    end if;
  end if;
  return new;
end $$;

comment on column public.freezer_boxes.counts_as_income is
  'Into freezer income on the Weekly P&L for week_id. Packing leftovers always; Added manually or Put away when packed the same order week it went in (Put away with no pack date too); anything else only when an admin says so. A box that doesn''t count is still freezer stock (in the freezer value).';
