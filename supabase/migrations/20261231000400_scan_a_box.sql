-- Scan a box, Grind or combine, Put it back (Lucas, 12/29/26; SPEC 34).
--
-- 1. freezer_grinds: what freezer boxes were pulled to go into (Ground Lamb, Le
--    Trim, ...), who and when, and one note. Its boxes are the take-outs with its
--    id (freezer_takes.grind_id, no foreign key: a second link between two tables
--    breaks the API's embeds).
-- 2. A take-out can be put back. It's never erased: put_back_* says who and when,
--    and it stops counting toward qty_left. The box is the same record, with the
--    same date in, value and freezer income week. On hand gets a plus line in the
--    same step.
-- 3. P&L. Week still open: the take-out stops counting (counts_in_pnl false).
--    Week closed: the take-out stays, and put_back_week and put_back_credit
--    record a fixed credit in the week the box went back ("Put back in the
--    freezer").
-- 4. A box sold with no order that comes back is a return (box_returns, from the
--    sale): a new freezer record, never income. The sale stays as it was.
-- 5. A box that came from the freezer and was unassigned on Packing goes back as
--    its own record. Before, that failed with a database error.
-- 6. Add to freezer and freezer counts never make a second record of a box that
--    was taken out.
--
-- No existing row is changed by this migration.
-- Undo: supabase/rollback/20261231000400_revert.sql

create table public.freezer_grinds (
  -- Made on the phone, so it works with no signal.
  id uuid primary key,
  going_into text not null check (btrim(going_into) <> '' and length(going_into) <= 80),
  note text not null default '',
  started_at timestamptz not null default now(),
  started_by uuid,
  started_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
comment on table public.freezer_grinds is
  'Freezer boxes pulled together to be ground or combined into something (going_into). The boxes are freezer_takes with this grind_id; ones with put_back_at went back unused. Makes no ground lamb in inventory. started_by is a profiles id (no foreign key on purpose).';
create trigger freezer_grinds_updated_at before update on public.freezer_grinds
  for each row execute function public.set_updated_at();
create trigger freezer_grinds_audit after insert or update or delete on public.freezer_grinds
  for each row execute function public.audit_row();
alter table public.freezer_grinds enable row level security;
-- Read like the boxes. Written only by the functions below.
create policy "freezer_grinds: read" on public.freezer_grinds for select to authenticated
  using ((select public.can_view_any(array['freezer', 'packing', 'halfwhole', 'week', 'orders', 'downloads', 'pnl'])));
revoke all on public.freezer_grinds from anon, authenticated;
grant select on public.freezer_grinds to authenticated;
grant all on public.freezer_grinds to service_role;
alter publication supabase_realtime add table public.freezer_grinds;

alter table public.freezer_takes drop constraint freezer_takes_reason_check;
alter table public.freezer_takes add constraint freezer_takes_reason_check
  check (reason in ('packed', 'half_whole', 'taken_out', 'sold', 'used', 'combined', 'discarded', 'not_found', 'other'));
alter table public.freezer_takes
  add column grind_id uuid,
  add column put_back_at timestamptz,
  add column put_back_by uuid,
  add column put_back_by_name text,
  add column put_back_client_id uuid unique,
  add column put_back_week date,
  add column put_back_credit numeric;
alter table public.freezer_takes
  add constraint freezer_takes_grind check ((reason = 'combined') = (grind_id is not null)),
  add constraint freezer_takes_credit check (put_back_week is null or put_back_at is not null);
create index freezer_takes_grind_idx on public.freezer_takes (grind_id) where grind_id is not null;
create index freezer_takes_credit_week on public.freezer_takes (put_back_week) where put_back_week is not null;
comment on column public.freezer_takes.put_back_at is
  'The box went back in the freezer unused: this take-out stays on record but no longer counts toward qty_left (12/29/26).';
comment on column public.freezer_takes.put_back_week is
  'Only when the take-out''s week was closed: the week that gets the credit on the P&L (put_back_credit, fixed when saved). The take-out still counts in its own week.';

-- A return can come from a sale with no order, not only from a packing row.
alter table public.box_returns alter column packing_weight_id drop not null;
alter table public.box_returns alter column customer_id drop not null;
alter table public.box_returns add column freezer_take_id uuid;
alter table public.box_returns add constraint box_returns_source
  check ((packing_weight_id is null) <> (freezer_take_id is null) and (packing_weight_id is null or customer_id is not null));
create unique index box_returns_sale_once on public.box_returns (freezer_take_id) where undone_at is null and freezer_take_id is not null;
comment on column public.box_returns.freezer_take_id is
  'The Sold take-out it came back from, when it was sold with no order (then no packing row or customer id; customer_name is what the sale said). No foreign key.';

-- ---------------------------------------------------------------------------
-- Small helpers (used only by the functions below)
-- ---------------------------------------------------------------------------
create function public.freezer_person()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select coalesce(nullif(btrim(display_name), ''), 'Someone') from public.profiles where id = auth.uid()), 'Back end');
$$;

-- A credit for this box is on the P&L already: its value is fixed.
create function public.freezer_box_credited(p_box uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.freezer_takes where box_id = p_box and put_back_week is not null);
$$;

-- The take-out a label's box is out on: its newest record, when nothing is left in it.
create function public.freezer_last_take(p_gtin text, p_serial text)
returns public.freezer_takes language sql stable security definer set search_path = '' as $$
  select t.* from (
    select id, qty_left from public.freezer_boxes
    where p_gtin is not null and p_serial is not null and gtin = p_gtin and serial = p_serial
    order by (qty_left > 0) desc, created_at desc, id limit 1) b
  join public.freezer_takes t on t.box_id = b.id and t.put_back_at is null
  where b.qty_left <= 0
  order by t.created_at desc, t.id limit 1;
$$;

-- "This box was taken out Mon, Dec 28 by Chris Panner for Ground Lamb."
create function public.freezer_take_words(p_take uuid)
returns text language sql stable security definer set search_path = '' as $$
  select 'This box ' || case t.reason
      when 'packed' then 'was packed for an order'
      when 'half_whole' then 'went to a half or whole order'
      when 'sold' then 'was sold'
      when 'discarded' then 'was discarded'
      when 'not_found' then 'was not found in a freezer count'
      else 'was taken out' end
    || ' ' || to_char(t.taken_on, 'Dy, FMMon FMDD')
    || coalesce(' by ' || nullif(btrim(pr.display_name), ''), '')
    || case when t.reason = 'combined' then ' for ' || coalesce(g.going_into, 'grinding')
            when t.source_log_id is not null and t.reason <> 'half_whole' then ' with Add or take out'
            when t.reason = 'sold' and btrim(t.note) <> '' then ' to ' || t.note
            when btrim(t.note) <> '' then ' (' || t.note || ')' else '' end || '.'
  from public.freezer_takes t
  left join public.freezer_grinds g on g.id = t.grind_id
  left join public.profiles pr on pr.id = t.created_by
  where t.id = p_take;
$$;

-- Refuses, saying where the box is, when it's somewhere else now.
create function public.freezer_elsewhere(p_box public.freezer_boxes)
returns void language plpgsql stable security definer set search_path = '' as $$
declare w record;
begin
  if p_box.gtin is null or p_box.serial is null then return; end if;
  if exists (select 1 from public.freezer_boxes x where x.gtin = p_box.gtin and x.serial = p_box.serial and x.id <> p_box.id and x.qty_left > 0) then
    raise exception 'This box is already in the freezer.' using errcode = '55000';
  end if;
  select pw.id, c.name, coalesce(o.week_id, pw.week_id) as week into w
  from public.packing_weights pw
  left join public.orders o on o.id = pw.order_id
  left join public.customers c on c.id = o.customer_id
  where pw.gtin = p_box.gtin and pw.serial = p_box.serial
    and not exists (select 1 from public.box_returns r where r.packing_weight_id = pw.id and r.undone_at is null)
  limit 1;
  if w.id is not null then
    raise exception '%', case when w.name is null then 'This box is in Not assigned on Packing. It wasn''t put back.'
      else 'This box is packed for ' || w.name || coalesce(', packing ' || to_char(w.week, 'Dy FMMon FMDD'), '') || '. It wasn''t put back.' end
      using errcode = '55000';
  end if;
  if exists (select 1 from public.freezer_boxes x where x.gtin = p_box.gtin and x.serial = p_box.serial and x.id <> p_box.id and x.created_at > p_box.created_at) then
    raise exception 'The app has a newer record of this box. Scan it again to see where it is.' using errcode = '55000';
  end if;
end $$;

-- A full copy of a packing row in deleted_records, before it goes (as delete_box keeps).
create function public.copy_packing_box(w public.packing_weights, p_reason text)
returns uuid language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare v_inv text; v_product text; v_tag text; v_id uuid;
begin
  select wk.invoice_number::text into v_inv from public.weeks wk where wk.id = w.week_id;
  select p.name into v_product from public.products p where p.id = w.product_id;
  select p.tag into v_tag from public.pallets p where p.id = w.pallet_id;
  insert into public.deleted_records (deleted_by, deleted_by_name, reason, entity_type, entity_key, summary, snapshot, restore_order, schema_version, context)
  values (auth.uid(), public.freezer_person(), p_reason, 'box', coalesce(w.serial, w.id::text),
    concat_ws(' · ', coalesce(v_product, w.product_id), trim_scale(w.weight)::text || ' lb', 'Not assigned',
      case when v_inv is not null then 'Inv ' || v_inv when w.week_id is not null then 'Week of ' || to_char(w.week_id, 'FMMon FMDD') end),
    jsonb_build_object('packing_weights', jsonb_build_array(to_jsonb(w))), '["packing_weights"]'::jsonb, public.schema_version(),
    jsonb_build_object('box_id', w.id, 'customer', null, 'customer_id', null, 'order_id', null, 'week_id', w.week_id,
      'invoice_number', v_inv, 'pallet_tag', v_tag, 'product', v_product))
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Put back: the same box record again
-- ---------------------------------------------------------------------------
create function public.freezer_put_back(p_take uuid, p_client uuid, p_at timestamptz)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  t public.freezer_takes;
  b public.freezer_boxes;
  v_at timestamptz := least(coalesce(p_at, now()), now());
  v_week date;
  v_credit numeric;
  v_closed boolean;
begin
  select * into t from public.freezer_takes where id = p_take for update;
  if t.id is null then
    raise exception 'That take-out is gone.' using errcode = 'P0002';
  end if;
  if t.put_back_at is not null then
    raise exception 'This box was already put back by %.', coalesce(nullif(t.put_back_by_name, ''), 'someone') using errcode = '23505';
  end if;
  if t.reason = 'sold' then
    raise exception 'This box was sold. Use It came back.' using errcode = '55000';
  elsif t.reason = 'half_whole' then
    raise exception 'This box went to a half or whole order. Change the order there to put it back.' using errcode = '55000';
  elsif t.source_log_id is not null then
    raise exception 'This came out with Add or take out. Remove that entry on the Freezer page to put it back.' using errcode = '55000';
  elsif t.packing_weight_id is not null then
    raise exception 'This box is packed for an order. Use Remove scan or Return to inventory.' using errcode = '55000';
  end if;
  select * into b from public.freezer_boxes where id = t.box_id for update;
  perform public.freezer_elsewhere(b);
  v_closed := t.counts_in_pnl and public.week_is_closed(t.week_id);
  if v_closed then
    -- The closed week keeps the expense. The credit goes in the week it went
    -- back, or this week if that one has closed too.
    v_week := public.order_week((v_at at time zone 'America/Los_Angeles')::date);
    if public.week_is_closed(v_week) then
      v_week := public.order_week(public.freezer_today());
    end if;
    if public.week_is_closed(v_week) then
      raise exception 'The week of % is closed on the Weekly P&L. Reopen it there to put this box back.', to_char(v_week, 'FMMon FMDD, YYYY') using errcode = '55000';
    end if;
    select round(v.value * t.qty / b.qty, 2) into v_credit from public.freezer_box_values v where v.box_id = b.id;
  end if;
  update public.freezer_takes
  set put_back_at = v_at, put_back_by = auth.uid(), put_back_by_name = public.freezer_person(), put_back_client_id = p_client,
      put_back_week = v_week, put_back_credit = v_credit, counts_in_pnl = case when v_closed then counts_in_pnl else false end
  where id = t.id;
  return b.id;
end $$;

-- Sold with no order, and it came back: a new record, never freezer income. The sale stays.
create function public.freezer_come_back(p_take uuid, p_client uuid, p_at timestamptz, p_count numeric)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  t public.freezer_takes;
  b public.freezer_boxes;
  v_at timestamptz := least(coalesce(p_at, now()), now());
  v_unit text;
  v_who text;
  v_box uuid;
  v_inv text;
  v_count numeric;
begin
  select * into t from public.freezer_takes where id = p_take for update;
  if t.id is null or t.reason <> 'sold' then
    raise exception 'That box wasn''t sold from the freezer.' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.box_returns where freezer_take_id = t.id and undone_at is null) then
    raise exception 'This box already came back.' using errcode = '23505';
  end if;
  select * into b from public.freezer_boxes where id = t.box_id for update;
  if b.gtin is null or b.serial is null then
    raise exception 'This box has no barcode on file, so it can''t be returned by scanning.' using errcode = '55000';
  end if;
  perform public.freezer_elsewhere(b);
  select unit into v_unit from public.products where id = b.product_id;
  v_who := coalesce(nullif(btrim(t.note), ''), 'a sale with no order');
  v_count := case when v_unit = 'lb' then null else coalesce(nullif(p_count, 0), b.count_in_box) end;
  select wk.invoice_number::text into v_inv from public.weeks wk where wk.id = t.week_id;
  insert into public.freezer_boxes (client_id, product_id, qty, count_in_box, weight_lb, gtin, serial, serial_date, case_no,
    pack_date, lot, raw_scan, product_confirmed, source, reason, note, added_on, counts_as_income)
  values (p_client, b.product_id, t.qty, v_count, b.weight_lb, b.gtin, b.serial, b.serial_date, b.case_no,
    b.pack_date, b.lot, b.raw_scan, b.product_confirmed, 'scan', 'returned', 'Sold to ' || v_who || '. Returned by ' || public.freezer_person(),
    (v_at at time zone 'America/Los_Angeles')::date, false)
  returning id into v_box;
  insert into public.box_returns (client_id, freezer_take_id, freezer_box_id, product_id, gtin, serial, lot, pack_date, weight_lb,
    customer_name, week_id, invoice_number, returned_at, returned_by, returned_by_name)
  values (p_client, t.id, v_box, b.product_id, b.gtin, b.serial, b.lot, b.pack_date, b.weight_lb, v_who, t.week_id, v_inv, v_at, auth.uid(), public.freezer_person());
  return v_box;
end $$;

-- What the phone calls. p: take_id, or take_client_id for a take-out that was saved on a phone; client_id; at; count_in_box (came back).
create function public.put_back_in_freezer(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_client uuid := nullif(p ->> 'client_id', '')::uuid;
  v_id uuid;
  v_box uuid;
  v_sold boolean;
begin
  if not public.can_change('freezer') then
    raise exception 'You can''t put boxes in the freezer.' using errcode = '42501';
  end if;
  if v_client is null then
    raise exception 'client_id is required.' using errcode = '22023';
  end if;
  -- Sent before (a retry after the signal dropped).
  select box_id into v_box from public.freezer_takes where put_back_client_id = v_client;
  if found then return v_box; end if;
  select id into v_box from public.freezer_boxes where client_id = v_client;
  if found then return v_box; end if;
  select id, reason = 'sold' into v_id, v_sold from public.freezer_takes
  where id = nullif(p ->> 'take_id', '')::uuid
     or (nullif(p ->> 'take_id', '') is null and client_id = nullif(p ->> 'take_client_id', '')::uuid);
  if v_id is null then
    raise exception 'That take-out isn''t saved, so there''s nothing to put back.' using errcode = 'P0002';
  end if;
  if coalesce((p ->> 'came_back')::boolean, false) or v_sold then
    return public.freezer_come_back(v_id, v_client, nullif(p ->> 'at', '')::timestamptz, nullif(p ->> 'count_in_box', '')::numeric);
  end if;
  return public.freezer_put_back(v_id, v_client, nullif(p ->> 'at', '')::timestamptz);
end $$;

create function public.set_grind_note(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_change('freezer') then
    raise exception 'You can''t change this.' using errcode = '42501';
  end if;
  update public.freezer_grinds set note = left(btrim(coalesce(p_note, '')), 300) where id = p_id;
  if not found then
    raise exception 'No box was saved for this yet, so there''s nowhere to keep the note.' using errcode = 'P0002';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Existing functions, changed only where a comment says 12/29/26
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
      new.qty_left := new.qty - coalesce((select sum(t.qty) from public.freezer_takes t where t.box_id = new.id and t.put_back_at is null), 0);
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
        (to_jsonb(new) - 'qty_left' - 'updated_at' - 'count_in_box' - 'gtin' - 'serial' - 'serial_date' - 'case_no' - 'raw_scan' - 'lot')
        <> (to_jsonb(old) - 'qty_left' - 'updated_at' - 'count_in_box' - 'gtin' - 'serial' - 'serial_date' - 'case_no' - 'raw_scan' - 'lot')) then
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

  -- The value behind a credit already recorded stays as it is (12/29/26).
  if tg_op = 'INSERT' or (tg_op = 'UPDATE' and not public.freezer_box_credited(new.id) and (new.product_id, new.qty, new.weight_lb, new.added_on) is distinct from (old.product_id, old.qty, old.weight_lb, old.added_on)) then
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
  if tg_op = 'UPDATE' and old.put_back_at is not null
     and (to_jsonb(new) - 'updated_at' - 'packing_weight_id') is distinct from (to_jsonb(old) - 'updated_at' - 'packing_weight_id') then
    raise exception 'This box was put back already. Its record can''t be changed.' using errcode = '55000';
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
declare v_rest boolean; v_week date; v_box uuid := coalesce(new.box_id, old.box_id); v_prev text := coalesce(current_setting('uvl.freezer_sync', true), '');
begin
  -- Marking a box put back leaves a closed week's P&L alone: its take-out still
  -- counts there, and the credit goes in another week (12/29/26).
  v_rest := tg_op = 'UPDATE'
    and (to_jsonb(new) - array['put_back_at', 'put_back_by', 'put_back_by_name', 'put_back_client_id', 'put_back_week', 'put_back_credit', 'packing_weight_id', 'updated_at'])
      = (to_jsonb(old) - array['put_back_at', 'put_back_by', 'put_back_by_name', 'put_back_client_id', 'put_back_week', 'put_back_credit', 'packing_weight_id', 'updated_at']);
  foreach v_week in array array[
    case when tg_op <> 'INSERT' and old.counts_in_pnl and not v_rest then old.week_id end,
    case when tg_op <> 'DELETE' and new.counts_in_pnl and not v_rest then new.week_id end,
    case when tg_op = 'DELETE' then old.put_back_week end,
    case when tg_op = 'UPDATE' and new.put_back_week is distinct from old.put_back_week then new.put_back_week end
  ] loop
    if v_week is not null and public.week_is_closed(v_week) then
      raise exception 'The week of % is closed on the Weekly P&L. Reopen it there to make changes.',
        to_char(v_week, 'FMMon FMDD, YYYY') using errcode = '55000';
    end if;
  end loop;

  perform set_config('uvl.freezer_sync', 'on', true);
  update public.freezer_boxes b
  set qty_left = b.qty - coalesce((select sum(t.qty) from public.freezer_takes t where t.box_id = b.id and t.put_back_at is null), 0)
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
        when 'combined' then 'Taken out for ' || coalesce((select g.going_into from public.freezer_grinds g where g.id = new.grind_id), 'grinding or combining')
        when 'discarded' then 'Discarded'
        when 'not_found' then 'Not found in a freezer count'
        when 'other' then new.note
        else 'Taken out' end
      || case when new.reason <> 'other' and btrim(new.note) <> '' then ': ' || new.note else '' end,
      new.id, new.created_by
    from public.freezer_boxes b where b.id = new.box_id;
  end if;
  -- Put back: On hand goes up again, in the same step (12/29/26).
  if tg_op = 'UPDATE' and old.put_back_at is null and new.put_back_at is not null then
    insert into public.freezer_log (entry_date, product_id, qty, note, freezer_take_id, created_by)
    select (new.put_back_at at time zone 'America/Los_Angeles')::date, b.product_id, new.qty,
      'Put back' || case new.reason
        when 'combined' then ': not used for ' || coalesce((select g.going_into from public.freezer_grinds g where g.id = new.grind_id), 'grinding')
        when 'used' then ': not used' || case when btrim(new.note) <> '' then ' for ' || new.note else '' end
        when 'discarded' then ': not discarded'
        when 'not_found' then ': found'
        when 'packed' then ': not packed for an order'
        else '' end,
      new.id, new.put_back_by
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
       or exists (select 1 from public.freezer_takes t where t.box_id = b.id and t.counts_in_pnl and public.week_is_closed(t.week_id))
       or public.freezer_box_credited(b.id) then
      update public.freezer_box_values v set note = v_closed
      where v.box_id = b.id and v.value is distinct from r.value and v.note <> v_closed
        and not public.freezer_box_credited(b.id);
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
  t record;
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
  -- Taken out before: the same record goes back, never a second one (12/29/26).
  select * into t from public.freezer_last_take(v_gtin, v_serial);
  if t.id is not null and t.reason <> 'packed' then
    raise exception '%', public.freezer_take_words(t.id) || case
      when t.reason = 'sold' then ' If it came back, scan it on Scan a box and tap It came back.'
      when t.reason = 'half_whole' then ' Change the order on Half and whole to put it back.'
      when t.source_log_id is not null then ' Remove that entry on the Freezer page to put it back.'
      else ' It wasn''t added again. Scan it on Scan a box and tap Put it back in the freezer.' end using errcode = 'P0001';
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

-- Take something out of a box. p: box_id (or box_client_id, for a box that was
-- added on the phone and hadn't uploaded), qty (default all that's left),
-- reason, note, taken_on or at (when, on the phone), client_id, lot (typed from
-- the label; kept only if the box has none), grind {id, into, note} (Grind or
-- combine: the record the box goes on), release (true: the order it was set
-- aside for needs another box).
create or replace function public.take_from_freezer(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_client uuid := nullif(p ->> 'client_id', '')::uuid;
  v_at timestamptz := least(coalesce(nullif(p ->> 'at', '')::timestamptz, now()), now());
  v_day date := coalesce(nullif(p ->> 'taken_on', '')::date, (least(coalesce(nullif(p ->> 'at', '')::timestamptz, now()), now()) at time zone 'America/Los_Angeles')::date);
  v_reason text := coalesce(nullif(p ->> 'reason', ''), 'taken_out');
  v_grind uuid := nullif(p -> 'grind' ->> 'id', '')::uuid;
  v_into text := btrim(coalesce(p -> 'grind' ->> 'into', ''));
  v_lot text := nullif(btrim(coalesce(p ->> 'lot', '')), '');
  b public.freezer_boxes;
  v_last uuid;
begin
  if not public.can_change('freezer') then
    raise exception 'You can''t take things out of the freezer.' using errcode = '42501';
  end if;
  if v_reason in ('packed', 'half_whole') then
    raise exception 'That reason is set by Packing or Half and whole.';
  end if;
  if (v_reason = 'combined') <> (v_grind is not null) then
    raise exception 'Say what the box is going into.' using errcode = '22023';
  end if;
  if v_client is not null then
    select id into v_id from public.freezer_takes where client_id = v_client;
    if found then return v_id; end if;
  end if;
  select * into b from public.freezer_boxes
  where id = nullif(p ->> 'box_id', '')::uuid
     or (nullif(p ->> 'box_id', '') is null and client_id = nullif(p ->> 'box_client_id', '')::uuid)
  for update;
  if b.id is null then
    raise exception 'That box is gone.' using errcode = 'P0002';
  end if;
  if b.qty_left <= 0 then
    select t.id into v_last from public.freezer_takes t where t.box_id = b.id and t.put_back_at is null order by t.created_at desc limit 1;
    raise exception '%', coalesce(public.freezer_take_words(v_last), 'This box isn''t in the freezer.') || ' Nothing more was taken out.' using errcode = '55000';
  end if;
  if v_lot is not null and b.lot is null then
    if v_lot !~ '^[0-9]{6}$' then
      raise exception 'A lot is 6 digits.' using errcode = '22023';
    end if;
    update public.freezer_boxes set lot = v_lot where id = b.id;
  end if;
  if v_grind is not null then
    insert into public.freezer_grinds (id, going_into, note, started_at, started_by, started_by_name)
    values (v_grind, v_into, btrim(coalesce(p -> 'grind' ->> 'note', '')), v_at, auth.uid(), public.freezer_person())
    on conflict (id) do nothing;
  end if;
  insert into public.freezer_takes (client_id, box_id, qty, taken_on, reason, note, count_id, counts_in_pnl, grind_id)
  values (v_client, b.id, coalesce(nullif(p ->> 'qty', '')::numeric, b.qty_left), v_day, v_reason, coalesce(p ->> 'note', ''),
    nullif(p ->> 'count_id', '')::uuid, coalesce((p ->> 'counts_in_pnl')::boolean, false), v_grind)
  returning id into v_id;
  -- Set aside for an order, and used anyway: that order needs another box.
  if coalesce((p ->> 'release')::boolean, false) then
    delete from public.freezer_pulls where box_id = b.id;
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
  w public.packing_weights;
  v_id uuid;
  v_client uuid := nullif(p ->> 'client_id', '')::uuid;
  v_unit text;
  t record;
begin
  if not (public.can_change('packing') or public.can_change('freezer')) then
    raise exception 'You can''t put boxes in the freezer.' using errcode = '42501';
  end if;
  if v_client is not null then
    select id into v_id from public.freezer_boxes where client_id = v_client;
    if found then return v_id; end if;
    select box_id into v_id from public.freezer_takes where put_back_client_id = v_client;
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
  -- It came from the freezer (12/29/26): its own record goes back. No new box, no
  -- new income. The packing row goes, with a full copy kept first.
  select * into t from public.freezer_takes where packing_weight_id = w.id and put_back_at is null;
  if t.id is null then
    select * into t from public.freezer_last_take(w.gtin, w.serial);
  end if;
  if t.id is not null and (t.reason = 'half_whole' or t.source_log_id is not null) then
    raise exception '% Put it back there first.', public.freezer_take_words(t.id) using errcode = 'P0001';
  end if;
  if t.id is not null and t.reason <> 'packed' or t.packing_weight_id = w.id then
    perform public.copy_packing_box(w, 'Put back in the freezer');
    if t.reason = 'sold' then
      delete from public.packing_weights where id = w.id;
      return public.freezer_come_back(t.id, v_client, coalesce(nullif(p ->> 'at', '')::timestamptz, now()), nullif(p ->> 'count_in_box', '')::numeric);
    end if;
    -- Let go of the packing row first, so the take-out stays on record.
    update public.freezer_takes set packing_weight_id = null where id = t.id;
    perform set_config('uvl.source', 'put back in the freezer (Packing)', true);
    delete from public.packing_weights where id = w.id;
    return public.freezer_put_back(t.id, v_client, coalesce(nullif(p ->> 'at', '')::timestamptz, now()));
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
  t record;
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
    -- Taken out before, and here it is: the same record goes back (12/29/26).
    select * into t from public.freezer_last_take(i.gtin, i.serial);
    if t.id is not null and t.reason <> 'packed' then
      if t.reason = 'half_whole' or t.source_log_id is not null then
        raise exception '% Box % is in this count. Put it back there first, or leave it out of the count.', public.freezer_take_words(t.id), i.serial using errcode = '55000';
      elsif t.reason = 'sold' then
        perform public.freezer_come_back(t.id, i.id, i.scanned_at, i.count_in_box);
      else
        perform public.freezer_put_back(t.id, i.id, i.scanned_at);
      end if;
      continue;
    end if;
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

-- ---------------------------------------------------------------------------
-- Who can call what
-- ---------------------------------------------------------------------------
revoke execute on function public.freezer_person() from public, anon, authenticated;
revoke execute on function public.freezer_box_credited(uuid) from public, anon, authenticated;
revoke execute on function public.freezer_last_take(text, text) from public, anon, authenticated;
revoke execute on function public.freezer_take_words(uuid) from public, anon, authenticated;
revoke execute on function public.freezer_elsewhere(public.freezer_boxes) from public, anon, authenticated;
revoke execute on function public.copy_packing_box(public.packing_weights, text) from public, anon, authenticated;
revoke execute on function public.freezer_put_back(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.freezer_come_back(uuid, uuid, timestamptz, numeric) from public, anon, authenticated;
revoke execute on function public.put_back_in_freezer(jsonb) from public, anon;
grant execute on function public.put_back_in_freezer(jsonb) to authenticated, service_role;
revoke execute on function public.set_grind_note(uuid, text) from public, anon;
grant execute on function public.set_grind_note(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Ask can read it
-- ---------------------------------------------------------------------------
create or replace view ai.freezer_takes as
  select id, box_id, qty, taken_on, week_id, reason, note, packing_weight_id, half_whole_order_id,
         counts_in_pnl, created_by, grind_id, put_back_at, put_back_by_name, put_back_week, put_back_credit
  from public.freezer_takes;
create view ai.freezer_grinds as
  select id, going_into, note, started_at, started_by_name from public.freezer_grinds;
insert into ai_private.view_areas (view_name, areas) values ('freezer_grinds', '{freezer,halfwhole,week,orders,downloads,pnl}');
create or replace view ai.box_returns as
  select id, packing_weight_id, freezer_box_id, product_id, gtin, serial, lot, pack_date, weight_lb, customer_id, customer_name,
         week_id, invoice_number, pallet_tag, returned_at, returned_by_name, undone_at, freezer_take_id
  from public.box_returns;
select ai_private.sync_reader_grants();
