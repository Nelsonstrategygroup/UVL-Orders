-- Undoes 20261130000100_freezer_box_counts.sql.
-- The data changes are put back by id: Ground Lamb's count goes with the
-- column; the two HLK boxes go back to Heart; the six 11/30 boxes stop counting
-- as freezer income (only if that week is still open). A line that was split
-- stays split (the extra boxes are ordinary boxes): put it back by hand.

select set_config('uvl.source', 'undo freezer page fixes (rollback)', false);
update public.freezer_boxes set product_id = 'cp-heart'
where id in ('980a8d25-ad62-42a2-94c4-4c8711d60269', '0e1d2d2e-e35b-49b4-90fc-f16a921bd3cd') and product_id = 'cp-kidney';
select set_config('uvl.freezer_sync', 'on', false);
update public.freezer_boxes set counts_as_income = false
where id in ('c08ee88f-ba51-46bf-bac4-ad1176d3f2ed', '1f6b14e1-1ab5-4791-8636-4788f88dcfb0',
  'b1c020af-301c-461e-8e89-06538d259957', '1c5e089e-e154-4600-8614-9dd6bc6cbf23',
  '2428b584-3640-4770-808d-65b98e781504', '7ab7c11b-bdb7-4147-942c-d7a353d8f6f7');
select set_config('uvl.freezer_sync', '', false);
select set_config('uvl.source', '', false);

drop function if exists public.set_freezer_box_count(uuid, numeric);
drop function if exists public.label_freezer_box(jsonb);
drop function if exists public.split_freezer_box(uuid, jsonb, text);

drop view if exists ai.freezer_boxes;
create view ai.freezer_boxes as
  select id, product_id, qty, qty_left, weight_lb, gtin, serial, serial_date, case_no, pack_date, lot,
         product_confirmed, source, reason, note, added_on, week_id, counts_as_income, count_id, created_by
  from public.freezer_boxes;
drop view if exists ai.freezer_count_items;
create view ai.freezer_count_items as
  select id, count_id, kind, product_id, qty, weight_lb, gtin, serial, pack_date, lot, decision, voided, scanned_at
  from public.freezer_count_items;
-- Re-grant the two views to the Ask readers as 20261126000100_ask_readers.sql does before running this.

-- The functions as they were (20261125000400).
create or replace function public.freezer_boxes_after()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare r record; v_week date; v_prev text := coalesce(current_setting('uvl.freezer_sync', true), '');
begin
  -- A box that counts in a closed week's P&L can't change (before or after).
  foreach v_week in array array[
    case when tg_op <> 'INSERT' and old.counts_as_income then old.week_id end,
    case when tg_op <> 'DELETE' and new.counts_as_income then new.week_id end
  ] loop
    if v_week is not null and public.week_is_closed(v_week)
      and (tg_op <> 'UPDATE' or (to_jsonb(new) - 'qty_left' - 'updated_at') <> (to_jsonb(old) - 'qty_left' - 'updated_at')) then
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
    order by o.week_id desc limit 1;
    if v_who is not null then
      raise exception 'This box is packed for %. It wasn''t added.', v_who using errcode = '23505';
    end if;
  end if;
  insert into public.freezer_boxes (client_id, product_id, qty, weight_lb, gtin, serial, serial_date, case_no,
    pack_date, lot, raw_scan, product_confirmed, source, reason, note, added_on, week_id, counts_as_income, count_id)
  values (v_client, p ->> 'product_id', (p ->> 'qty')::numeric, nullif(p ->> 'weight_lb', '')::numeric, v_gtin, v_serial,
    nullif(p ->> 'serial_date', '')::date, nullif(p ->> 'case_no', ''), nullif(p ->> 'pack_date', '')::date,
    nullif(p ->> 'lot', ''), nullif(p ->> 'raw_scan', ''), coalesce((p ->> 'product_confirmed')::boolean, true),
    v_source, coalesce(nullif(p ->> 'reason', ''), case when v_source = 'packing' then 'leftover' else 'added_manually' end),
    coalesce(p ->> 'note', ''), coalesce(nullif(p ->> 'added_on', '')::date, public.freezer_today()),
    nullif(p ->> 'week_id', '')::date, coalesce((p ->> 'counts_as_income')::boolean, false),
    nullif(p ->> 'count_id', '')::uuid)
  returning id into v_id;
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
  perform set_config('uvl.source', 'leftover put in the freezer (Packing)', true);
  v_id := public.add_to_freezer(jsonb_build_object(
    'client_id', v_client,
    'product_id', w.product_id,
    'qty', coalesce(nullif(p ->> 'qty', '')::numeric, w.weight),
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
      pack_date, lot, raw_scan, product_confirmed, source, reason, added_on, count_id, created_by)
    values (i.id, i.product_id, i.qty, i.weight_lb, i.gtin, i.serial, i.serial_date, i.case_no,
      i.pack_date, i.lot, i.raw_scan, i.product_confirmed, 'count',
      case c.kind when 'stock_in' then 'stock_in' else 'found' end, c.count_date, p_count, i.created_by)
    on conflict (client_id) do nothing;
  end loop;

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


alter table public.freezer_count_items drop column count_in_box;
alter table public.freezer_boxes drop column count_in_box;
