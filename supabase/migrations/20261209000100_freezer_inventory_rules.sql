-- Freezer stock as projected income, and as an inventory asset (Lucas, 12/8/26). SPEC 17.9.
--
-- Kathy's rule stays: product going into the freezer counts as income the week
-- it goes in, at 90% of its default sale price, valued on the box. What's new:
--
-- 1. Every take-out counts as Out of freezer, at the value the box went in at,
--    in the take-out's week. Before, only boxes that had counted going in were
--    taken back, and only when packed for an order. Now opening stock (never
--    counted going in) also comes out at its 90% value when it sells, and a
--    box discarded, not found, used or taken out comes out the same way, with
--    its reason on the P&L detail. The freezer is stock on hand (an inventory
--    asset): whatever leaves it takes its value with it.
-- 2. Add to freezer: "Put away outside packing" in an open week counts as
--    freezer income by default, for everyone (Chris can't see the admin tick
--    box, so before this nothing he put away ever counted). Found, Other,
--    Added manually and freezer counts don't, unless an admin ticks it.
-- 3. set_freezer_income no longer changes a box's take-outs (they always count).
--
-- Data Lucas OK'd on 12/8/26, by id, so a rebuilt database is untouched:
-- 4. Four Raven boxes (lot 111326, typed in on 11/17, counted in INV 3004) were
--    scanned in again on 12/7. The scanned copies are removed and their labels
--    and counts go on the typed boxes, so each box is in the freezer once and
--    INV 3004 keeps its value.
-- 5. The eight boxes packed 12/7 and put away that day count as INV 3006's
--    freezer income. The 23 boxes packed 9/9 to 11/9 and scanned in on 12/7
--    stay opening stock: in the freezer value, not income.
-- 6. The pre-app Mixed Shanks box (30.4 lb) sold to Emerson on its Nov 16
--    order: its take-out goes to the week of Nov 16 (INV 3004) and counts as
--    Out of freezer (-$206.57).
-- 7. Any other take-out in an open week now counts (rule 1).
--
-- No new tables, columns or foreign keys. Undo: supabase/rollback/20261209000100_revert.sql

-- ---------------------------------------------------------------------------
-- 1. Take-outs: every one counts on the P&L
-- ---------------------------------------------------------------------------
create or replace function public.freezer_takes_before()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare b record;
begin
  if tg_op = 'UPDATE' and (new.box_id, new.qty) is distinct from (old.box_id, old.qty) then
    raise exception 'A take-out can''t be changed. Remove it and take out again.';
  end if;
  if tg_op = 'INSERT' then
    select * into b from public.freezer_boxes where id = new.box_id for update;
    if new.qty > b.qty_left then
      raise exception 'Only % left in that box.', trim(to_char(b.qty_left, 'FM999990.##')) using errcode = '23514';
    end if;
    if new.week_id is null then
      new.week_id := public.order_week(new.taken_on);
    end if;
    -- Whatever leaves the freezer takes its value with it (Lucas, 12/8/26).
    new.counts_in_pnl := true;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Put away outside packing counts by default
-- ---------------------------------------------------------------------------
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
    -- A leftover from Packing counts by itself. An admin decides for anything
    -- else (the tick box starts on for Put away). Anyone else: Put away
    -- counts; nothing else does. Never in a closed week (Lucas, 12/8/26).
    if new.source = 'packing' then
      new.counts_as_income := true;
    elsif not public.is_admin() then
      new.counts_as_income := new.source in ('manual', 'scan') and new.reason = 'put_away'
        and not public.week_is_closed(new.week_id);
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

-- ---------------------------------------------------------------------------
-- 3. Freezer income on a box: its take-outs stay as they are
-- ---------------------------------------------------------------------------
create or replace function public.set_freezer_income(p_id uuid, p_counts boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change whether this counts as freezer income.' using errcode = '42501';
  end if;
  update public.freezer_boxes set counts_as_income = p_counts where id = p_id;
end $$;
revoke execute on function public.set_freezer_income(uuid, boolean) from public, anon;
grant execute on function public.set_freezer_income(uuid, boolean) to authenticated, service_role;

comment on column public.freezer_takes.counts_in_pnl is
  'Out of freezer on the P&L for week_id, at the value the box went in at. Every take-out counts (Lucas, 12/8/26); false only on take-outs in a week closed before then.';
comment on column public.freezer_boxes.counts_as_income is
  'Into freezer income on the Weekly P&L for week_id. Packing leftovers always; Put away outside packing in an open week by default; anything else only when an admin ticks it. A box that doesn''t count is still freezer stock (in the freezer value).';

-- ---------------------------------------------------------------------------
-- 4 to 7. Data Lucas OK'd (12/8/26)
-- ---------------------------------------------------------------------------
select set_config('uvl.source', 'freezer income fixes, Lucas 12/8/26 (migration)', false);
select set_config('uvl.freezer_sync', 'on', false);

-- 4. The four Raven boxes scanned in twice: keep the typed box (counted in INV 3004), give it the label.
do $$
declare
  pair record;
  s record;
begin
  for pair in
    select * from (values
      ('f2e3bdd7-ecb0-455b-a819-74a49ce6e0fb'::uuid, '25dd8367-8ce7-4d2a-9fd7-c0af11426010'::uuid),
      ('31d054c3-2acd-47ff-adce-89568fe166e2'::uuid, '81fb36de-420d-466d-bb73-665133f53515'::uuid),
      ('e2777690-3e6c-4e44-85a5-2719d56acb45'::uuid, '75087bf8-7e2b-4bf6-8403-823a306f4f39'::uuid),
      ('1c56c1be-6375-4b9e-9e8c-2dd31373a63b'::uuid, '376d6e9f-8c0e-4a88-ba68-0f662aaed77d'::uuid)
    ) as v(scanned, typed)
  loop
    select * into s from public.freezer_boxes b
    where b.id = pair.scanned
      and b.qty_left = b.qty
      and not exists (select 1 from public.freezer_takes t where t.box_id = b.id)
      and exists (select 1 from public.freezer_boxes t
                  where t.id = pair.typed and t.serial is null and t.qty_left = t.qty
                    and t.product_id = b.product_id and t.weight_lb = b.weight_lb and t.lot = b.lot);
    if not found then
      continue;
    end if;
    delete from public.freezer_boxes where id = pair.scanned;
    update public.freezer_boxes
    set gtin = s.gtin, serial = s.serial, serial_date = s.serial_date, case_no = s.case_no,
        pack_date = coalesce(pack_date, s.pack_date), raw_scan = coalesce(raw_scan, s.raw_scan),
        count_in_box = coalesce(count_in_box, s.count_in_box),
        qty = case when count_in_box is null and s.count_in_box is not null then s.qty else qty end
    where id = pair.typed;
  end loop;
end $$;

-- 5. The eight boxes packed and put away 12/7: INV 3006 freezer income.
update public.freezer_boxes set counts_as_income = true
where id in ('2d700d59-1811-4926-a1ca-54335284a0be', '77546b1f-3a8c-47c0-8f4d-8f1e4f708233',
  '2d5dd31f-3f42-45ec-ae5e-744a2a671051', '857c8912-fdef-4f7c-b0ee-8828bacbaa47',
  '6c20f02d-2812-4516-bf93-5bd326f0f1f1', 'bff13479-0d96-49f6-80e0-8dbc6c8e4cbf',
  'de4382af-77a8-4c87-8a39-70ff23b1e135', '63a75a4d-3e04-47b4-91f1-f063711708e5')
  and not counts_as_income
  and not public.week_is_closed(week_id);

-- 6. The pre-app Mixed Shanks box went out on Emerson's Nov 16 order.
update public.freezer_takes set week_id = '2026-11-16', counts_in_pnl = true
where id = '24b3b252-3117-416b-a131-2e8d8b988baa'
  and week_id = '2026-11-23'
  and not public.week_is_closed('2026-11-16')
  and not public.week_is_closed('2026-11-23');

-- 7. Every other take-out in an open week counts.
update public.freezer_takes set counts_in_pnl = true
where not counts_in_pnl and not public.week_is_closed(week_id);

select set_config('uvl.freezer_sync', '', false);
select set_config('uvl.source', '', false);

-- ---------------------------------------------------------------------------
-- 8. Out of freezer is an expense line now: its adjustments are expense-side
--    (an amount adds to the expense). None had been made on 12/8/26.
-- ---------------------------------------------------------------------------
alter table public.pnl_adjustments
  drop constraint pnl_adjustments_side,
  add constraint pnl_adjustments_side check (
    line_key is null
    or side = case when line_key in ('income', 'freezer_in') then 'income' else 'expense' end);
