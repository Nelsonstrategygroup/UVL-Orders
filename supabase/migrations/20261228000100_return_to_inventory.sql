-- Return to inventory (Lucas, 12/21/26, Part 6). SPEC 17.10.
--
-- A box that shipped and came back goes into freezer stock with its own serial,
-- lot, pack date and weight. box_returns records it: which customer and
-- shipment, who and when.
--
-- The order, shipment, packing row and invoice it came back from are never
-- changed (credits are separate). So:
--   - The return is its own row; nothing is written on the packing row (a write
--     there would refresh draft invoices, and a closed week refuses it).
--   - When the box ships again it gets a second packing row.
--     packing_weights.return_no is how many times the box had come back when
--     the row was made (0 the first time), and the "one row per serial" rule is
--     now one row per serial and return_no: scanning a box twice for the same
--     trip is still refused.
--
-- A return is never freezer income. Shipping it again is Out of freezer at its
-- value (90% of the default price), as any freezer box.
--
-- No foreign keys from box_returns: a second link between two tables breaks the
-- API's embeds, and the record must outlive what it points to.
-- Undo: supabase/rollback/20261228000100_revert.sql

create table public.box_returns (
  id uuid primary key default gen_random_uuid(),
  -- Made on the phone (sending twice saves once); the freezer box has the same one.
  client_id uuid unique,
  -- The packing row it came back from, and its freezer box. Plain ids.
  packing_weight_id uuid not null,
  freezer_box_id uuid not null,
  -- The box, as it shipped.
  product_id text not null,
  gtin text not null,
  serial text not null,
  lot text,
  pack_date date,
  weight_lb numeric,
  -- Where it came back from, as it was then.
  customer_id uuid not null,
  customer_name text not null,
  week_id date not null,
  invoice_number text,
  pallet_tag text,
  returned_at timestamptz not null default now(),
  returned_by uuid,
  returned_by_name text not null default '',
  -- Taken back because it was a mistake (the freezer box was removed, nothing taken out).
  undone_at timestamptz,
  undone_by uuid,
  created_at timestamptz not null default now()
);
comment on table public.box_returns is
  'A box that shipped and came back to freezer stock: the box, the customer and shipment it came from, who and when. The original order, shipment and invoice are not changed. undone_at: recorded by mistake and taken back.';
create unique index box_returns_once on public.box_returns (packing_weight_id) where undone_at is null;
create index box_returns_serial on public.box_returns (gtin, serial);

alter table public.box_returns enable row level security;
create policy "box_returns: read" on public.box_returns for select to authenticated
  using ((select public.can_view_any(array['packing', 'freezer', 'downloads'])));
revoke all on public.box_returns from anon, authenticated;
grant select on public.box_returns to authenticated;
grant all on public.box_returns to service_role;
create trigger box_returns_audit after insert or update or delete on public.box_returns
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- A serial once per trip
-- ---------------------------------------------------------------------------
alter table public.packing_weights add column return_no int not null default 0 check (return_no >= 0);
comment on column public.packing_weights.return_no is
  'How many times this box (GTIN and serial) had come back to inventory when it was packed here: 0 the first time. One row per box and return_no.';
drop index public.packing_weights_box_idx;
create unique index packing_weights_box_idx on public.packing_weights (gtin, serial, return_no) where serial is not null;

create function public.packing_weights_return_no()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- A deleted box put back keeps the number it had.
  if current_setting('uvl.restoring', true) = 'on' then return new; end if;
  new.return_no := case when new.gtin is null or new.serial is null then 0 else (
    select count(*) from public.box_returns r where r.gtin = new.gtin and r.serial = new.serial and r.undone_at is null) end;
  return new;
end $$;
revoke execute on function public.packing_weights_return_no() from public, anon, authenticated;
create trigger packing_weights_return_no before insert on public.packing_weights
  for each row execute function public.packing_weights_return_no();

-- The shipment a box came back from stays as it was: its row can't be moved to another store or deleted.
create function public.packing_weights_returned_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_op = 'DELETE' or (new.order_id, new.gtin, new.serial) is distinct from (old.order_id, old.gtin, old.serial))
     and exists (select 1 from public.box_returns r where r.packing_weight_id = old.id and r.undone_at is null) then
    raise exception 'This box came back and was returned to inventory. The shipment it came from stays as it was.' using errcode = '55000';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke execute on function public.packing_weights_returned_guard() from public, anon, authenticated;
create trigger packing_weights_returned_guard before delete or update of order_id, gtin, serial on public.packing_weights
  for each row execute function public.packing_weights_returned_guard();

-- ---------------------------------------------------------------------------
-- The freezer: a new way in
-- ---------------------------------------------------------------------------
alter table public.freezer_boxes drop constraint freezer_boxes_reason_check;
alter table public.freezer_boxes add constraint freezer_boxes_reason_check
  check (reason in ('added_manually', 'found', 'put_away', 'leftover', 'stock_in', 'returned', 'other'));

-- As in 20261209000200, plus returns.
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

-- As in 20261130000100, plus the log line for a return.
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

-- As in 20261130000100: a box that came back isn't "packed for" that customer.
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

-- As in 20261110000200: a box that came back can be packed again.
create or replace function public.record_box(p jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_client uuid := (p ->> 'client_id')::uuid;
  -- Null for an unassigned box (no open order needed it); then week_id says which week.
  v_order uuid := nullif(p ->> 'order_id', '')::uuid;
  v_week date := nullif(p ->> 'week_id', '')::date;
  v_pallet uuid := nullif(p ->> 'pallet_id', '')::uuid;
  v_box_type text := nullif(p ->> 'box_type_id', '');
  v_route text := nullif(p ->> 'route', '');
  v_suggested uuid := nullif(p ->> 'suggested_order_id', '')::uuid;
  -- The stores on Chris's screen when he tapped one (11/10/26), as shown.
  v_offered text := nullif(left(btrim(coalesce(p ->> 'offered', '')), 500), '');
  v_planned int := nullif(p ->> 'planned_boxes', '')::int;
  v_count int;
  v_product text := p ->> 'product_id';
  v_source text := coalesce(p ->> 'source', 'scan');
  v_gtin text := nullif(p ->> 'gtin', '');
  v_serial text := nullif(p ->> 'serial', '');
  v_pack date := nullif(p ->> 'pack_date', '')::date;
  v_lot text := nullif(btrim(coalesce(p ->> 'lot', '')), '');
  v_off boolean := coalesce((p ->> 'off_order')::boolean, false);
  v_existing record;
  v_known text;
  v_mapped text;
  v_id uuid;
  v_box int;
  -- Which box of this customer's product (its place on the packing sheet) and its label number.
  v_slot int := nullif(p ->> 'slot', '')::int;
  v_label int := nullif(p ->> 'label_no', '')::int;
begin
  if not public.can_change('packing') then
    raise exception 'You don''t have permission to pack.' using errcode = '42501';
  end if;
  if v_client is null then
    raise exception 'client_id is required.' using errcode = '22023';
  end if;
  if v_source not in ('scan', 'manual') then
    raise exception 'source must be scan or manual.' using errcode = '22023';
  end if;

  -- Sent before (a retry after a dropped connection).
  select id into v_id from public.packing_weights where client_id = v_client;
  if v_id is not null then
    return jsonb_build_object('status', 'already', 'id', v_id);
  end if;

  -- The same box recorded already, from this phone or another.
  if v_serial is not null then
    select w.id, w.order_id, c.name as customer into v_existing
    from public.packing_weights w
    left join public.orders o on o.id = w.order_id
    left join public.customers c on c.id = o.customer_id
    where w.gtin = v_gtin and w.serial = v_serial
      -- A box that came back can ship again: only a shipment it hasn't come back from counts (12/22/26).
      and not exists (select 1 from public.box_returns r where r.packing_weight_id = w.id and r.undone_at is null);
    if v_existing.id is not null then
      insert into public.packing_conflicts (kind, message, order_id, product_id, gtin, serial, client_id, details)
      values ('duplicate-box',
              format('Box %s was scanned twice. It is already recorded for %s.', v_serial, coalesce(v_existing.customer, 'unassigned boxes')),
              v_order, v_product, v_gtin, v_serial, v_client, p);
      return jsonb_build_object('status', 'duplicate', 'id', v_existing.id, 'customer', coalesce(v_existing.customer, 'unassigned boxes'));
    end if;
  end if;

  if v_order is null and v_week is null then
    raise exception 'A box needs an order or a week.' using errcode = '22023';
  end if;
  if v_order is not null and not exists (select 1 from public.orders where id = v_order) then
    insert into public.packing_conflicts (kind, message, product_id, gtin, serial, client_id, details)
    values ('order-gone', 'A box was scanned for an order that no longer exists.', v_product, v_gtin, v_serial, v_client, p);
    return jsonb_build_object('status', 'gone');
  end if;

  if v_lot is null then
    raise exception 'Every box needs a lot.' using errcode = '23514';
  end if;

  -- Box numbers run 1, 2, 3 within an order.
  select coalesce(max(box_no), 0) + 1 into v_box from public.packing_weights where order_id = v_order;
  if v_order is not null then v_box := coalesce(v_box, 1); else v_box := null; end if;

  insert into public.packing_weights (
    order_id, week_id, box_type_id, route, suggested_order_id, product_id, weight, box_no, slot, label_no, source, gtin, serial, serial_date, case_no, pack_date, lot,
    pallet_id, raw_scan, photo_path, client_id, scanned_at, off_order, offered
  ) values (
    v_order, case when v_order is null then v_week end, v_box_type, v_route, v_suggested, v_product, (p ->> 'weight')::numeric, v_box, v_slot, v_label, v_source, v_gtin, v_serial,
    nullif(p ->> 'serial_date', '')::date, nullif(p ->> 'case_no', ''), v_pack, v_lot,
    v_pallet, nullif(p ->> 'raw_scan', ''), nullif(p ->> 'photo_path', ''),
    v_client, coalesce(nullif(p ->> 'scanned_at', '')::timestamptz, now()), v_off, v_offered
  ) returning id into v_id;

  -- Remember the lot for this GTIN + pack date, or flag one that differs.
  if v_gtin is not null and v_pack is not null then
    select lot into v_known from public.lots where gtin = v_gtin and pack_date = v_pack;
    if v_known is null then
      insert into public.lots (gtin, pack_date, lot) values (v_gtin, v_pack, v_lot) on conflict do nothing;
    elsif v_known <> v_lot then
      insert into public.packing_conflicts (kind, message, order_id, product_id, gtin, serial, client_id, details)
      values ('lot-differs',
              format('Box %s has lot %s, but lot %s is on file for this product and pack date.', coalesce(v_serial, '(no serial)'), v_lot, v_known),
              v_order, v_product, v_gtin, v_serial, v_client, p);
    end if;
  end if;

  -- A GTIN mapped to a different product than the box was saved as.
  if v_gtin is not null then
    select product_id into v_mapped from public.gtin_products where gtin = v_gtin;
    if v_mapped is not null and v_mapped <> v_product then
      insert into public.packing_conflicts (kind, message, order_id, product_id, gtin, serial, client_id, details)
      values ('gtin-differs', 'A box was saved as a different product than its label''s GTIN is set to.',
              v_order, v_product, v_gtin, v_serial, v_client, p);
    end if;
  end if;

  -- The product isn't on the order any more (and the packer didn't choose to add it).
  if v_order is not null and not v_off and not exists (select 1 from public.order_lines where order_id = v_order and product_id = v_product) then
    insert into public.packing_conflicts (kind, message, order_id, product_id, gtin, serial, client_id, details)
    values ('order-changed', 'A box was packed for a product that is no longer on this order.',
            v_order, v_product, v_gtin, v_serial, v_client, p);
  end if;

  -- More boxes than planned (two phones packing the same line offline): saved, and flagged for Kathy.
  if v_order is not null and v_planned is not null then
    select count(*) into v_count from public.packing_weights where order_id = v_order and product_id = v_product;
    if v_count > v_planned then
      insert into public.packing_conflicts (kind, message, order_id, product_id, gtin, serial, client_id, details)
      values ('over-packed', format('%s boxes are packed where %s were planned.', v_count, v_planned),
              v_order, v_product, v_gtin, v_serial, v_client, p);
    end if;
  end if;

  return jsonb_build_object('status', 'saved', 'id', v_id, 'box_no', v_box);
end;
$$;

-- A return taken back (its freezer box removed, added by mistake): the record stays, marked undone.
create function public.freezer_box_return_undone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.box_returns set undone_at = now(), undone_by = auth.uid()
  where freezer_box_id = old.id and undone_at is null;
  return null;
end $$;
revoke execute on function public.freezer_box_return_undone() from public, anon, authenticated;
create trigger freezer_boxes_return_undone after delete on public.freezer_boxes
  for each row when (old.reason = 'returned') execute function public.freezer_box_return_undone();

-- ---------------------------------------------------------------------------
-- Return a box
-- ---------------------------------------------------------------------------
-- p: client_id, weight_id (the packing row it came back from), count_in_box (blank: not counted), at (when, on the phone).
create function public.return_box_to_inventory(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid := nullif(p ->> 'client_id', '')::uuid;
  v_at timestamptz := least(coalesce(nullif(p ->> 'at', '')::timestamptz, now()), now());
  v_day date;
  v_count numeric := nullif(nullif(p ->> 'count_in_box', ''), '0')::numeric;
  w public.packing_weights;
  o record;
  pr record;
  v_product text;
  v_inv text;
  v_tag text;
  v_name text;
  v_box uuid;
begin
  if not (public.can_change('packing') or public.can_change('freezer')) then
    raise exception 'You can''t return boxes to inventory.' using errcode = '42501';
  end if;
  if v_client is null then
    raise exception 'client_id is required.' using errcode = '22023';
  end if;
  select freezer_box_id into v_box from public.box_returns where client_id = v_client;
  if found then return v_box; end if;

  select * into w from public.packing_weights where id = nullif(p ->> 'weight_id', '')::uuid for update;
  if not found then
    raise exception 'That box is gone from Packing.' using errcode = 'P0002';
  end if;
  if w.gtin is null or w.serial is null then
    raise exception 'This box has no barcode on file, so it can''t be returned by scanning.' using errcode = '55000';
  end if;
  if exists (select 1 from public.box_returns where packing_weight_id = w.id and undone_at is null) then
    raise exception 'This box was already returned to inventory.' using errcode = '23505';
  end if;
  if exists (select 1 from public.freezer_boxes where gtin = w.gtin and serial = w.serial and qty_left > 0) then
    raise exception 'This box is already in the freezer.' using errcode = '23505';
  end if;
  select ord.week_id, ord.customer_id, c.name into o
  from public.orders ord join public.customers c on c.id = ord.customer_id where ord.id = w.order_id;
  if not found then
    raise exception 'This box isn''t on a store, so there''s nothing to return.' using errcode = '55000';
  end if;
  -- Packed today: it hasn't shipped. Boxes ship the day after packing.
  v_day := (v_at at time zone 'America/Los_Angeles')::date;
  if (coalesce(w.scanned_at, w.created_at) at time zone 'America/Los_Angeles')::date >= v_day then
    raise exception 'This box was packed today, so it hasn''t shipped. Use Remove scan.' using errcode = '55000';
  end if;

  -- A ground lamb case goes back as the case (the freezer keeps it as packs); any other box as its label says.
  select id, unit, case_of into pr from public.products where id = w.product_id;
  v_product := case when pr.case_of is not null then pr.id else coalesce(w.label_product_id, w.product_id) end;
  select id, unit, case_of into pr from public.products where id = v_product;
  if pr.case_of is not null then v_count := 1; end if;
  if pr.unit = 'lb' then v_count := null; end if;

  select i.number into v_inv from public.invoices i
  where i.week_id = o.week_id and i.customer_id = o.customer_id and i.sale_no is null and i.status <> 'void'
  order by i.created_at desc limit 1;
  if v_inv is null then
    select wk.invoice_number::text into v_inv from public.weeks wk where wk.id = o.week_id;
  end if;
  select tag into v_tag from public.pallets where id = w.pallet_id;
  select coalesce(nullif(btrim(display_name), ''), 'Someone') into v_name from public.profiles where id = auth.uid();

  insert into public.freezer_boxes (client_id, product_id, qty, count_in_box, weight_lb, gtin, serial, serial_date, case_no,
    pack_date, lot, raw_scan, source, reason, note, added_on, counts_as_income)
  values (v_client, v_product, case when pr.unit = 'lb' then w.weight else coalesce(v_count, 1) end, v_count,
    w.weight, w.gtin, w.serial, w.serial_date, w.case_no, w.pack_date, w.lot, w.raw_scan, 'scan', 'returned',
    'From ' || o.name || coalesce(', INV ' || v_inv, '') || coalesce('. Returned by ' || v_name, ''), v_day, false)
  returning id into v_box;

  insert into public.box_returns (client_id, packing_weight_id, freezer_box_id, product_id, gtin, serial, lot, pack_date, weight_lb,
    customer_id, customer_name, week_id, invoice_number, pallet_tag, returned_at, returned_by, returned_by_name)
  values (v_client, w.id, v_box, v_product, w.gtin, w.serial, w.lot, w.pack_date, w.weight,
    o.customer_id, o.name, o.week_id, v_inv, v_tag, v_at, auth.uid(), coalesce(v_name, 'Back end'));
  return v_box;
end $$;
revoke execute on function public.return_box_to_inventory(jsonb) from public, anon;
grant execute on function public.return_box_to_inventory(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Ask can read the returns
-- ---------------------------------------------------------------------------
create view ai.box_returns as
  select id, packing_weight_id, freezer_box_id, product_id, gtin, serial, lot, pack_date, weight_lb, customer_id, customer_name,
         week_id, invoice_number, pallet_tag, returned_at, returned_by_name, undone_at
  from public.box_returns;
insert into ai_private.view_areas (view_name, areas) values ('box_returns', '{packing,freezer,downloads}');
select ai_private.sync_reader_grants();
