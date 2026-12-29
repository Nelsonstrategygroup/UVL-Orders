-- Undo 20261231000400_scan_a_box. Refuses once it has been used: the grind
-- records, put-backs and returned sales would be lost.
do $$
begin
  if exists (select 1 from public.freezer_grinds)
     or exists (select 1 from public.freezer_takes where put_back_at is not null or reason = 'combined')
     or exists (select 1 from public.box_returns where freezer_take_id is not null) then
    raise exception 'Boxes have been pulled to grind, put back, or come back from a sale. Undoing this would lose their records.';
  end if;
end $$;
delete from ai_private.view_areas where view_name = 'freezer_grinds';
drop view ai.freezer_grinds;
drop view ai.freezer_takes;
create view ai.freezer_takes as
  select id, box_id, qty, taken_on, week_id, reason, note, packing_weight_id, half_whole_order_id,
         counts_in_pnl, created_by
  from public.freezer_takes;
drop view ai.box_returns;
create view ai.box_returns as
  select id, packing_weight_id, freezer_box_id, product_id, gtin, serial, lot, pack_date, weight_lb, customer_id, customer_name,
         week_id, invoice_number, pallet_tag, returned_at, returned_by_name, undone_at
  from public.box_returns;
select ai_private.sync_reader_grants();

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
    elsif new.reason = 'returned' then
      -- A box that came back is stock again, never income (Lucas, 12/21/26).
      new.counts_as_income := false;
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
    if new.reason = 'returned' and new.counts_as_income then
      raise exception 'A returned box doesn''t count as freezer income.' using errcode = '23514';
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

create or replace function public.freezer_boxes_after()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare r record; v_week date; v_prev text := coalesce(current_setting('uvl.freezer_sync', true), '');
begin
  -- A box that counts in a closed week's P&L can't change (before or after).
  -- Its count and label don't touch the P&L, so they can (11/30/26).
  foreach v_week in array array[
    case when tg_op <> 'INSERT' and old.counts_as_income then old.week_id end,
    case when tg_op <> 'DELETE' and new.counts_as_income then new.week_id end
  ] loop
    if v_week is not null and public.week_is_closed(v_week)
      and (tg_op <> 'UPDATE' or
        (to_jsonb(new) - 'qty_left' - 'updated_at' - 'count_in_box' - 'gtin' - 'serial' - 'serial_date' - 'case_no' - 'raw_scan')
        <> (to_jsonb(old) - 'qty_left' - 'updated_at' - 'count_in_box' - 'gtin' - 'serial' - 'serial_date' - 'case_no' - 'raw_scan')) then
      raise exception 'The week of % is closed on the Weekly P&L. Reopen it there to make changes.',
        to_char(v_week, 'FMMon FMDD, YYYY') using errcode = '55000';
    end if;
  end loop;

  perform set_config('uvl.freezer_sync', 'on', true);
  if tg_op = 'INSERT' then
    insert into public.freezer_log (entry_date, product_id, qty, note, freezer_box_id, created_by)
    values (new.added_on, new.product_id, new.qty,
      case new.reason
        when 'leftover' then 'Leftover from packing'
        when 'found' then 'Found in freezer'
        when 'put_away' then 'Put away outside packing'
        when 'stock_in' then 'Freezer stock-in count'
        when 'returned' then 'Returned to inventory'
        when 'other' then new.note
        else 'Added manually' end
      || case when new.reason <> 'other' and btrim(new.note) <> '' then ': ' || new.note else '' end,
      new.id, new.created_by);
  elsif tg_op = 'UPDATE' and (new.product_id, new.qty, new.added_on) is distinct from (old.product_id, old.qty, old.added_on) then
    update public.freezer_log set product_id = new.product_id, qty = new.qty, entry_date = new.added_on
    where freezer_box_id = new.id;
    -- A take-out's log line follows the box's product.
    update public.freezer_log l set product_id = new.product_id
    from public.freezer_takes t where t.box_id = new.id and l.freezer_take_id = t.id;
  end if;

  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and (new.product_id, new.qty, new.weight_lb, new.added_on) is distinct from (old.product_id, old.qty, old.weight_lb, old.added_on)) then
    select * into r from public.freezer_value(new.product_id, new.qty, new.weight_lb, new.added_on);
    insert into public.freezer_box_values (box_id, priced_on, price_product_id, price, price_unit, percent, value, note)
    values (new.id, new.added_on, r.price_product_id, r.price, r.price_unit, r.percent, r.value, r.note)
    on conflict (box_id) do update set priced_on = excluded.priced_on, price_product_id = excluded.price_product_id,
      price = excluded.price, price_unit = excluded.price_unit, percent = excluded.percent, value = excluded.value, note = excluded.note;
  end if;
  -- Put back what an outer trigger had (they nest).
  perform set_config('uvl.freezer_sync', v_prev, true);
  return null;
end $$;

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

create or replace function public.freezer_takes_after()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_week date; v_box uuid := coalesce(new.box_id, old.box_id); v_prev text := coalesce(current_setting('uvl.freezer_sync', true), '');
begin
  foreach v_week in array array[
    case when tg_op <> 'INSERT' and old.counts_in_pnl then old.week_id end,
    case when tg_op <> 'DELETE' and new.counts_in_pnl then new.week_id end
  ] loop
    if v_week is not null and public.week_is_closed(v_week) then
      raise exception 'The week of % is closed on the Weekly P&L. Reopen it there to make changes.',
        to_char(v_week, 'FMMon FMDD, YYYY') using errcode = '55000';
    end if;
  end loop;

  perform set_config('uvl.freezer_sync', 'on', true);
  update public.freezer_boxes b
  set qty_left = b.qty - coalesce((select sum(t.qty) from public.freezer_takes t where t.box_id = b.id), 0)
  where b.id = v_box;
  -- Half and whole orders log their own take-outs (set_half_whole_status), and a take-out
  -- made from a count-based log line already has that line.
  if tg_op = 'INSERT' and new.reason <> 'half_whole' and new.source_log_id is null then
    insert into public.freezer_log (entry_date, product_id, qty, note, freezer_take_id, created_by)
    select new.taken_on, b.product_id, -new.qty,
      case new.reason
        when 'packed' then 'Packed for an order'
        when 'sold' then 'Sold'
        when 'used' then 'Used'
        when 'discarded' then 'Discarded'
        when 'not_found' then 'Not found in a freezer count'
        when 'other' then new.note
        else 'Taken out' end
      || case when new.reason <> 'other' and btrim(new.note) <> '' then ': ' || new.note else '' end,
      new.id, new.created_by
    from public.freezer_boxes b where b.id = new.box_id;
  end if;
  -- Put back what an outer trigger had (they nest).
  perform set_config('uvl.freezer_sync', v_prev, true);
  return null;
end $$;

create or replace function public.reprice_freezer_boxes(p_from date, p_price_product text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
  r record;
  n int := 0;
  v_closed text := 'Not re-priced: a week this box counts in is closed on the Weekly P&L. Reopen it to re-price.';
begin
  for b in
    select fb.id, fb.product_id, fb.qty, fb.weight_lb, fb.added_on, fb.week_id, fb.counts_as_income
    from public.freezer_boxes fb
    where (p_from is null or fb.added_on >= p_from)
      and (p_price_product is null or public.pack_group_product(fb.product_id) = p_price_product)
  loop
    select * into r from public.freezer_value(b.product_id, b.qty, b.weight_lb, b.added_on);
    if (b.counts_as_income and public.week_is_closed(b.week_id))
       or exists (select 1 from public.freezer_takes t where t.box_id = b.id and t.counts_in_pnl and public.week_is_closed(t.week_id)) then
      update public.freezer_box_values v set note = v_closed
      where v.box_id = b.id and v.value is distinct from r.value and v.note <> v_closed;
      continue;
    end if;
    update public.freezer_box_values v
    set priced_on = b.added_on, price_product_id = r.price_product_id, price = r.price, price_unit = r.price_unit,
        percent = r.percent, value = r.value, note = r.note
    where v.box_id = b.id
      and (v.price_product_id, v.price, v.price_unit, v.percent, v.value, v.note)
        is distinct from (r.price_product_id, r.price, r.price_unit, r.percent, r.value, r.note);
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;

create or replace function public.add_to_freezer(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_client uuid := nullif(p ->> 'client_id', '')::uuid;
  v_source text := coalesce(nullif(p ->> 'source', ''), 'manual');
  v_gtin text := nullif(p ->> 'gtin', '');
  v_serial text := nullif(p ->> 'serial', '');
  v_who text;
begin
  if v_source = 'packing' then
    if not (public.can_change('packing') or public.can_change('freezer')) then
      raise exception 'You can''t put boxes in the freezer.' using errcode = '42501';
    end if;
  elsif not public.can_change('freezer') then
    raise exception 'You can''t add to the freezer.' using errcode = '42501';
  end if;
  if v_client is not null then
    select id into v_id from public.freezer_boxes where client_id = v_client;
    if found then return v_id; end if;
  end if;
  if v_serial is not null and v_gtin is not null then
    if exists (select 1 from public.freezer_boxes where gtin = v_gtin and serial = v_serial and qty_left > 0) then
      raise exception 'This box is already in the freezer.' using errcode = '23505';
    end if;
    select coalesce(c.name, 'a customer') into v_who
    from public.packing_weights w join public.orders o on o.id = w.order_id
    left join public.customers c on c.id = o.customer_id
    where w.gtin = v_gtin and w.serial = v_serial
      -- A shipment the box came back from doesn't hold it any more (12/22/26).
      and not exists (select 1 from public.box_returns r where r.packing_weight_id = w.id and r.undone_at is null)
    order by o.week_id desc limit 1;
    if v_who is not null then
      raise exception 'This box is packed for %. It wasn''t added.', v_who using errcode = '23505';
    end if;
    -- Still in Not assigned on Packing (11/30/26): it would be in both places.
    -- A leftover put in the freezer from Packing comes through here with its
    -- Packing box, which is removed straight after.
    if v_source <> 'packing' and exists (
      select 1 from public.packing_weights w where w.gtin = v_gtin and w.serial = v_serial and w.order_id is null) then
      raise exception 'This box is in Not assigned on Packing. Use "Leftover? Put in freezer" there.' using errcode = '23505';
    end if;
  end if;
  insert into public.freezer_boxes (client_id, product_id, qty, weight_lb, gtin, serial, serial_date, case_no,
    pack_date, lot, raw_scan, product_confirmed, source, reason, note, added_on, week_id, counts_as_income, count_id,
    count_in_box)
  values (v_client, p ->> 'product_id', (p ->> 'qty')::numeric, nullif(p ->> 'weight_lb', '')::numeric, v_gtin, v_serial,
    nullif(p ->> 'serial_date', '')::date, nullif(p ->> 'case_no', ''), nullif(p ->> 'pack_date', '')::date,
    nullif(p ->> 'lot', ''), nullif(p ->> 'raw_scan', ''), coalesce((p ->> 'product_confirmed')::boolean, true),
    v_source, coalesce(nullif(p ->> 'reason', ''), case when v_source = 'packing' then 'leftover' else 'added_manually' end),
    coalesce(p ->> 'note', ''), coalesce(nullif(p ->> 'added_on', '')::date, public.freezer_today()),
    nullif(p ->> 'week_id', '')::date, coalesce((p ->> 'counts_as_income')::boolean, false),
    nullif(p ->> 'count_id', '')::uuid,
    nullif(nullif(p ->> 'count_in_box', ''), '0')::numeric)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.take_from_freezer(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_client uuid := nullif(p ->> 'client_id', '')::uuid;
  v_box uuid := (p ->> 'box_id')::uuid;
begin
  if not public.can_change('freezer') then
    raise exception 'You can''t take things out of the freezer.' using errcode = '42501';
  end if;
  if coalesce(p ->> 'reason', '') in ('packed', 'half_whole') then
    raise exception 'That reason is set by Packing or Half and whole.';
  end if;
  if v_client is not null then
    select id into v_id from public.freezer_takes where client_id = v_client;
    if found then return v_id; end if;
  end if;
  insert into public.freezer_takes (client_id, box_id, qty, taken_on, reason, note, count_id, counts_in_pnl)
  select v_client, b.id, coalesce(nullif(p ->> 'qty', '')::numeric, b.qty_left),
    coalesce(nullif(p ->> 'taken_on', '')::date, public.freezer_today()),
    coalesce(nullif(p ->> 'reason', ''), 'taken_out'), coalesce(p ->> 'note', ''),
    nullif(p ->> 'count_id', '')::uuid, coalesce((p ->> 'counts_in_pnl')::boolean, false)
  from public.freezer_boxes b where b.id = v_box
  returning id into v_id;
  if v_id is null then
    raise exception 'That box is gone.';
  end if;
  return v_id;
end $$;

create or replace function public.put_box_in_freezer(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  w record;
  v_id uuid;
  v_client uuid := nullif(p ->> 'client_id', '')::uuid;
  v_unit text;
begin
  if not (public.can_change('packing') or public.can_change('freezer')) then
    raise exception 'You can''t put boxes in the freezer.' using errcode = '42501';
  end if;
  if v_client is not null then
    select id into v_id from public.freezer_boxes where client_id = v_client;
    if found then return v_id; end if;
  end if;
  select * into w from public.packing_weights
  where id = nullif(p ->> 'weight_id', '')::uuid or client_id = nullif(p ->> 'weight_client_id', '')::uuid
  for update
  limit 1;
  if not found then
    raise exception 'That box is gone from Packing.' using errcode = 'P0002';
  end if;
  if w.order_id is not null then
    raise exception 'This box is on a store now. It wasn''t put in the freezer.' using errcode = '55000';
  end if;
  select unit into v_unit from public.products where id = w.product_id;
  perform set_config('uvl.source', 'leftover put in the freezer (Packing)', true);
  v_id := public.add_to_freezer(jsonb_build_object(
    'client_id', v_client,
    'product_id', w.product_id,
    'qty', coalesce(nullif(p ->> 'qty', '')::numeric, case when v_unit = 'lb' then w.weight else 1 end),
    'count_in_box', case when v_unit = 'lb' then null else nullif(p ->> 'count_in_box', '') end,
    'weight_lb', w.weight,
    'gtin', w.gtin, 'serial', w.serial, 'serial_date', w.serial_date, 'case_no', w.case_no,
    'pack_date', w.pack_date, 'lot', w.lot, 'raw_scan', w.raw_scan,
    'product_confirmed', true,
    'source', 'packing', 'reason', 'leftover', 'note', coalesce(p ->> 'note', ''),
    'added_on', coalesce((w.scanned_at at time zone 'America/Los_Angeles')::date, public.freezer_today()),
    'week_id', coalesce(w.week_id, public.order_week(public.freezer_today()))));
  delete from public.packing_weights where id = w.id;
  return v_id;
end $$;

create or replace function public.apply_freezer_count(p_count uuid, p_adds uuid[], p_removals jsonb, p_results jsonb, p_anyway boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
  i record;
  r jsonb;
  v_waiting int;
begin
  if not public.can_change('freezer') then
    raise exception 'You can''t count the freezer.' using errcode = '42501';
  end if;
  select * into c from public.freezer_counts where id = p_count for update;
  if not found then
    raise exception 'That count is gone.';
  end if;
  if c.status <> 'open' then
    raise exception 'This count was already finished.' using errcode = '55000';
  end if;
  select coalesce(sum(waiting), 0) into v_waiting from public.freezer_count_devices where count_id = p_count;
  if v_waiting > 0 and not coalesce(p_anyway, false) then
    raise exception '% scans haven''t uploaded yet. Apply when every phone has signal.', v_waiting using errcode = '55000';
  end if;
  if v_waiting > 0 and not public.is_admin() then
    raise exception 'Only an admin can apply a count while scans are still waiting.' using errcode = '42501';
  end if;

  perform set_config('uvl.source', case c.kind when 'stock_in' then 'freezer stock-in count' else 'freezer count' end, true);
  for i in
    select * from public.freezer_count_items
    where count_id = p_count and not voided and id = any (coalesce(p_adds, '{}'))
    order by scanned_at
  loop
    if i.product_id is null then
      raise exception 'A box in this count has no product yet. Choose its product first.';
    end if;
    -- Already in the freezer (added another way since): skip it.
    continue when i.serial is not null and i.gtin is not null
      and exists (select 1 from public.freezer_boxes b where b.gtin = i.gtin and b.serial = i.serial and b.qty_left > 0);
    insert into public.freezer_boxes (client_id, product_id, qty, weight_lb, gtin, serial, serial_date, case_no,
      pack_date, lot, raw_scan, product_confirmed, source, reason, added_on, count_id, created_by, count_in_box)
    values (i.id, i.product_id, i.qty, i.weight_lb, i.gtin, i.serial, i.serial_date, i.case_no,
      i.pack_date, i.lot, i.raw_scan, i.product_confirmed, 'count',
      case c.kind when 'stock_in' then 'stock_in' else 'found' end, c.count_date, p_count, i.created_by, i.count_in_box)
    on conflict (client_id) do nothing;
  end loop;

  -- A box the app has, counted with how many are in it: the box gets that count.
  update public.freezer_boxes b set count_in_box = i2.count_in_box
  from public.freezer_count_items i2
  where i2.count_id = p_count and not i2.voided and i2.count_in_box is not null
    and i2.gtin is not null and i2.serial is not null
    and b.gtin = i2.gtin and b.serial = i2.serial and b.qty_left > 0
    and b.count_in_box is distinct from i2.count_in_box;

  for r in select * from jsonb_array_elements(coalesce(p_removals, '[]'::jsonb)) loop
    insert into public.freezer_takes (box_id, qty, taken_on, reason, note, count_id)
    select b.id, b.qty_left, c.count_date, coalesce(nullif(r ->> 'reason', ''), 'not_found'), coalesce(r ->> 'note', ''), p_count
    from public.freezer_boxes b where b.id = (r ->> 'box_id')::uuid and b.qty_left > 0;
  end loop;

  update public.freezer_counts
  set status = 'applied', applied_by = auth.uid(), applied_at = now(), results = p_results,
      applied_anyway = v_waiting > 0
  where id = p_count;
end $$;

drop function public.put_back_in_freezer(jsonb);
drop function public.set_grind_note(uuid, text);
drop function public.freezer_put_back(uuid, uuid, timestamptz);
drop function public.freezer_come_back(uuid, uuid, timestamptz, numeric);
drop function public.freezer_elsewhere(public.freezer_boxes);
drop function public.copy_packing_box(public.packing_weights, text);
drop function public.freezer_take_words(uuid);
drop function public.freezer_last_take(text, text);
drop function public.freezer_box_credited(uuid);
drop function public.freezer_person();

drop index public.box_returns_sale_once;
alter table public.box_returns drop constraint box_returns_source;
alter table public.box_returns drop column freezer_take_id;
alter table public.box_returns alter column packing_weight_id set not null;
alter table public.box_returns alter column customer_id set not null;
alter table public.freezer_takes drop constraint freezer_takes_grind, drop constraint freezer_takes_credit;
alter table public.freezer_takes drop column grind_id, drop column put_back_at, drop column put_back_by, drop column put_back_by_name,
  drop column put_back_client_id, drop column put_back_week, drop column put_back_credit;
alter table public.freezer_takes drop constraint freezer_takes_reason_check;
alter table public.freezer_takes add constraint freezer_takes_reason_check
  check (reason in ('packed', 'half_whole', 'taken_out', 'sold', 'used', 'discarded', 'not_found', 'other'));
drop table public.freezer_grinds;
