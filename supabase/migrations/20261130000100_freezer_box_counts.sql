-- Freezer page: boxes, pounds and counts (Lucas, 11/30/26). SPEC 17.8.
--
-- Additive. Freezer value, how packing puts leftovers in the freezer, and
-- which week freezer income counts in don't change.
--
-- 1. freezer_boxes.count_in_box: how many are in the box, in the product's
--    unit (pieces or packs), when someone counted. Blank: not recorded.
--    qty stays what it was (the amount the freezer log, take-outs and the
--    value use: the count when one was typed, else 1 box, or the weight for a
--    product sold by the pound), so a count never changes the value.
--    freezer_count_items gets the same column for counts.
-- 2. set_freezer_box_count: change a box's count later (admin and packing).
-- 3. label_freezer_box: a box typed in with no label gets the label of the
--    box scanned on Packing, so it comes out of the freezer when packed
--    (Scan boxes asks "Is this the 39.85 lb Racks box from the freezer?").
-- 4. split_freezer_box: admin. A typed-in line ("40 packs, several boxes")
--    becomes single boxes, each with a weight and maybe a count. A different
--    total needs a reason (a split may also be a correction).
-- 5. add_to_freezer, put_box_in_freezer, apply_freezer_count take the count.
--    add_to_freezer also refuses a box that's still in Not assigned on
--    Packing (it would be in both places).
-- 6. A closed week's box can still get a count or a label (neither touches
--    the P&L).
-- 7. Data Lucas OK'd on 11/30/26:
--    - Ground Lamb 5 lb, lot 111326 (Nov 17): count 40 packs (Mohawk's count).
--    - The two Nov 17 "Heart" boxes (29.45 and 17.35 lb, mixed heart, liver
--      and kidney) become Kidney, the product Packing records HLK boxes
--      under. HLK is valued at Heart's price, so the value stays $98.07 and
--      $57.78 and the P&L doesn't change.
--    - The six boxes scanned in on 11/30 count as freezer income (week of
--      Nov 30, at the value they went in at).
--
-- No new foreign keys. Undo: supabase/rollback/20261130000100_revert.sql

-- ---------------------------------------------------------------------------
-- 1. The count columns
-- ---------------------------------------------------------------------------
alter table public.freezer_boxes
  add column count_in_box numeric check (count_in_box is null or count_in_box > 0);
comment on column public.freezer_boxes.count_in_box is
  'How many are in the box, in the product''s unit (pieces or packs), when someone counted. Null: not recorded (never assume 1). Only for products not sold by the pound. Doesn''t change the value (qty does).';

alter table public.freezer_count_items
  add column count_in_box numeric check (count_in_box is null or count_in_box > 0);
comment on column public.freezer_count_items.count_in_box is
  'How many were in the box when it was counted, if someone counted. Null: not recorded.';

-- ---------------------------------------------------------------------------
-- 6. A closed week: a count or a label can still change
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 5. Adding takes the count
-- ---------------------------------------------------------------------------
-- p: as before, plus count_in_box (blank: not counted).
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
revoke execute on function public.add_to_freezer(jsonb) from public, anon;
grant execute on function public.add_to_freezer(jsonb) to authenticated, service_role;

-- p: as before, plus count_in_box (blank: not counted). qty blank: 1 box (the weight for a product sold by the pound).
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
revoke execute on function public.put_box_in_freezer(jsonb) from public, anon;
grant execute on function public.put_box_in_freezer(jsonb) to authenticated, service_role;

-- A count's adds carry their count; a box matched in a count gets the count it was given.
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
revoke execute on function public.apply_freezer_count(uuid, uuid[], jsonb, jsonb, boolean) from public, anon;
grant execute on function public.apply_freezer_count(uuid, uuid[], jsonb, jsonb, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Change a box's count (admin and packing). Null: not recorded.
-- ---------------------------------------------------------------------------
create or replace function public.set_freezer_box_count(p_id uuid, p_count numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_unit text;
begin
  if not (public.can_change('freezer') or public.can_change('packing')) then
    raise exception 'You can''t change freezer boxes.' using errcode = '42501';
  end if;
  select p.unit into v_unit from public.freezer_boxes b join public.products p on p.id = b.product_id where b.id = p_id;
  if not found then
    raise exception 'That box is gone.';
  end if;
  if v_unit = 'lb' and p_count is not null then
    raise exception 'This product is sold by the pound. Its weight is its amount.';
  end if;
  if p_count is not null and p_count <= 0 then
    raise exception 'Type how many, more than 0, or leave it blank.';
  end if;
  perform set_config('uvl.source', 'count in box changed (Freezer)', true);
  update public.freezer_boxes set count_in_box = p_count where id = p_id;
end $$;
revoke execute on function public.set_freezer_box_count(uuid, numeric) from public, anon;
grant execute on function public.set_freezer_box_count(uuid, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. A typed-in box gets the label of the box scanned on Packing (Lucas, 11/30/26).
-- p: box_id, gtin, serial, serial_date, case_no, pack_date, lot, raw_scan.
-- Sent from the phone just before that box is saved to a store, so the
-- packing trigger then takes it out of the freezer. The weight and value stay
-- as they went in. Done twice: once.
-- ---------------------------------------------------------------------------
create or replace function public.label_freezer_box(p jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
  v_gtin text := nullif(p ->> 'gtin', '');
  v_serial text := nullif(p ->> 'serial', '');
begin
  if not (public.can_change('packing') or public.can_change('freezer')) then
    raise exception 'You can''t change freezer boxes.' using errcode = '42501';
  end if;
  if v_gtin is null or v_serial is null then
    raise exception 'The label has no GTIN or serial.';
  end if;
  select * into b from public.freezer_boxes where id = (p ->> 'box_id')::uuid for update;
  if not found then
    raise exception 'That freezer box is gone.' using errcode = 'P0002';
  end if;
  -- Already this label: nothing to do.
  if b.gtin = v_gtin and b.serial = v_serial then
    return;
  end if;
  if b.serial is not null then
    raise exception 'That freezer box already has a label.' using errcode = '55000';
  end if;
  if b.qty_left <= 0 then
    raise exception 'That freezer box isn''t in the freezer any more.' using errcode = '55000';
  end if;
  if exists (select 1 from public.freezer_boxes where gtin = v_gtin and serial = v_serial and qty_left > 0) then
    raise exception 'Another box in the freezer has this label.' using errcode = '23505';
  end if;
  perform set_config('uvl.source', 'label matched to a freezer box (Scan boxes)', true);
  update public.freezer_boxes
  set gtin = v_gtin, serial = v_serial,
      serial_date = coalesce(serial_date, nullif(p ->> 'serial_date', '')::date),
      case_no = coalesce(case_no, nullif(p ->> 'case_no', '')),
      pack_date = coalesce(pack_date, nullif(p ->> 'pack_date', '')::date),
      lot = coalesce(lot, nullif(p ->> 'lot', '')),
      raw_scan = coalesce(raw_scan, nullif(p ->> 'raw_scan', ''))
  where id = b.id;
end $$;
revoke execute on function public.label_freezer_box(jsonb) from public, anon;
grant execute on function public.label_freezer_box(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Split a typed-in line into single boxes (admin, Lucas 11/30/26).
-- p_boxes: [{weight_lb, count_in_box}], at least one, each with a weight.
-- The first keeps the line's record (and its history); the rest are new
-- boxes with the same product, lot, dates, week and freezer income. Each is
-- valued by its own weight, so a different total weight changes the value:
-- a reason is needed then (and when the count differs).
-- ---------------------------------------------------------------------------
create or replace function public.split_freezer_box(p_id uuid, p_boxes jsonb, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
  v_unit text;
  x jsonb;
  n int := 0;
  v_w numeric;
  v_c numeric;
  v_total_w numeric := 0;
  v_total_c numeric := 0;
  v_all_counted boolean := true;
  v_note text;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not public.is_admin() then
    raise exception 'Only an admin can split a freezer line.' using errcode = '42501';
  end if;
  select * into b from public.freezer_boxes where id = p_id for update;
  if not found then
    raise exception 'That freezer line is gone.';
  end if;
  if b.serial is not null then
    raise exception 'This is a single scanned box. Only a typed-in line can be split.';
  end if;
  if b.qty_left <> b.qty or exists (select 1 from public.freezer_takes where box_id = b.id) then
    raise exception 'Something has been taken out of this line already, so it can''t be split.';
  end if;
  if jsonb_typeof(p_boxes) <> 'array' or jsonb_array_length(p_boxes) < 1 then
    raise exception 'Add at least one box.';
  end if;
  select unit into v_unit from public.products where id = b.product_id;
  for x in select * from jsonb_array_elements(p_boxes) loop
    v_w := nullif(x ->> 'weight_lb', '')::numeric;
    v_c := case when v_unit = 'lb' then null else nullif(nullif(x ->> 'count_in_box', ''), '0')::numeric end;
    if v_w is null or v_w <= 0 then
      raise exception 'Every box needs its weight.';
    end if;
    if v_c is not null and v_c < 0 then
      raise exception 'A count can''t be below 0.';
    end if;
    v_total_w := v_total_w + v_w;
    v_total_c := v_total_c + coalesce(v_c, 0);
    v_all_counted := v_all_counted and v_c is not null;
  end loop;
  if v_reason = '' and (v_total_w is distinct from b.weight_lb
      or (b.count_in_box is not null and (not v_all_counted or v_total_c <> b.count_in_box))) then
    raise exception 'The boxes don''t add up to the line. Say why (a correction, or what changed).';
  end if;

  v_note := btrim(b.note || case when btrim(b.note) <> '' then ' ' else '' end
    || 'Split from one line of ' || coalesce(trim(to_char(b.weight_lb, 'FM999990.###')), '?') || ' lb'
    || coalesce(', ' || trim(to_char(b.count_in_box, 'FM999990.##')) || ' counted', '')
    || ' into ' || jsonb_array_length(p_boxes) || ' boxes on ' || to_char(public.freezer_today(), 'FMMM/FMDD/YY')
    || case when v_reason <> '' then ': ' || v_reason else '' end || '.');
  perform set_config('uvl.source', 'freezer line split into boxes (Freezer)', true);

  for x in select * from jsonb_array_elements(p_boxes) loop
    n := n + 1;
    v_w := (x ->> 'weight_lb')::numeric;
    v_c := case when v_unit = 'lb' then null else nullif(nullif(x ->> 'count_in_box', ''), '0')::numeric end;
    if n = 1 then
      update public.freezer_boxes
      set weight_lb = v_w, count_in_box = v_c,
          qty = case when v_unit = 'lb' then v_w else coalesce(v_c, 1) end,
          note = v_note
      where id = b.id;
    else
      insert into public.freezer_boxes (product_id, qty, weight_lb, pack_date, lot, product_confirmed, source, reason,
        note, added_on, week_id, counts_as_income, count_in_box)
      values (b.product_id, case when v_unit = 'lb' then v_w else coalesce(v_c, 1) end, v_w, b.pack_date, b.lot,
        b.product_confirmed, b.source, b.reason, v_note, b.added_on, b.week_id, b.counts_as_income, v_c);
    end if;
  end loop;
end $$;
revoke execute on function public.split_freezer_box(uuid, jsonb, text) from public, anon;
grant execute on function public.split_freezer_box(uuid, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The Ask assistant's views show the count too.
-- ---------------------------------------------------------------------------
create or replace view ai.freezer_boxes as
  select id, product_id, qty, qty_left, weight_lb, gtin, serial, serial_date, case_no, pack_date, lot,
         product_confirmed, source, reason, note, added_on, week_id, counts_as_income, count_id, created_by,
         count_in_box
  from public.freezer_boxes;
create or replace view ai.freezer_count_items as
  select id, count_id, kind, product_id, qty, weight_lb, gtin, serial, pack_date, lot, decision, voided, scanned_at,
         count_in_box
  from public.freezer_count_items;

-- ---------------------------------------------------------------------------
-- 7. Data Lucas OK'd (11/30/26). By id, so a rebuilt database is untouched.
-- ---------------------------------------------------------------------------
select set_config('uvl.source', 'freezer page fixes, Lucas 11/30/26 (migration)', false);

-- Ground Lamb 5 lb, lot 111326: Mohawk's count of 40 packs. Weight, qty and value as they are.
update public.freezer_boxes set count_in_box = 40
where id = 'daf39fca-92d8-4999-b185-3db2c54df91c' and count_in_box is null;

-- The two mixed heart, liver and kidney boxes: HLK, recorded under Kidney like Packing's HLK boxes.
update public.freezer_boxes set product_id = 'cp-kidney'
where id in ('980a8d25-ad62-42a2-94c4-4c8711d60269', '0e1d2d2e-e35b-49b4-90fc-f16a921bd3cd')
  and product_id = 'cp-heart'
  and exists (select 1 from public.products where id = 'cp-kidney');

-- The six boxes scanned in on 11/30 count as freezer income (an admin's choice, made here).
select set_config('uvl.freezer_sync', 'on', false);
update public.freezer_boxes set counts_as_income = true
where id in ('c08ee88f-ba51-46bf-bac4-ad1176d3f2ed', '1f6b14e1-1ab5-4791-8636-4788f88dcfb0',
  'b1c020af-301c-461e-8e89-06538d259957', '1c5e089e-e154-4600-8614-9dd6bc6cbf23',
  '2428b584-3640-4770-808d-65b98e781504', '7ab7c11b-bdb7-4147-942c-d7a353d8f6f7')
  and not counts_as_income;
select set_config('uvl.freezer_sync', '', false);
select set_config('uvl.source', '', false);
