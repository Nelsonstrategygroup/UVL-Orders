-- Freezer pulls (Lucas, 12/13/26): which freezer box each From freezer label
-- says to pull, oldest first, kept once the labels or the pick list print so
-- reprints and the pick list show the same boxes.
--
-- 1. freezer_pulls: a line's boxes (order + product), in order. A box is on
--    one line at most. Saved by save_freezer_pulls when labels print; read
--    with freezer_pulls_for_week, which also says when a box has left the
--    freezer some other way than being packed on that order ("gone"), so the
--    app picks the next oldest and flags the label as changed.
-- 2. packing_weights.freezer_skipped_box_id: Scan boxes, "An older box is in
--    the freezer ... Use this one anyway?" Yes: the box the labels named is
--    kept on the packing record and let go from its line (record_freezer_skip).
--
-- Links: freezer_pulls points at orders and freezer_boxes only. No link to
-- weeks, products or profiles, and freezer_skipped_box_id has no link at all:
-- a second path between two tables breaks the API's embeds (12/2/26).
-- Nothing here changes orders, prices, freezer amounts, value or income.
-- Undo: supabase/rollback/20261214000100_revert.sql

create table public.freezer_pulls (
  id uuid primary key default gen_random_uuid(),
  -- The order week (no link on purpose; see above).
  week_id date not null,
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id text not null,
  box_id uuid not null unique references public.freezer_boxes (id) on delete cascade,
  -- 1 = the line's first box.
  position int not null check (position > 0),
  assigned_at timestamptz not null default now(),
  assigned_by uuid default auth.uid()
);
create index freezer_pulls_week on public.freezer_pulls (week_id);
create index freezer_pulls_line on public.freezer_pulls (order_id, product_id);
comment on table public.freezer_pulls is
  'Which freezer box each From freezer box label says to pull (oldest first), saved when labels or the pick list print (12/13/26).';

alter table public.freezer_pulls enable row level security;
create policy "freezer_pulls: read" on public.freezer_pulls for select to authenticated
  using ((select public.can_view_any(array['packing', 'week', 'orders'])));
create policy "freezer_pulls: change" on public.freezer_pulls for all to authenticated
  using ((select public.can_change('packing') or public.can_change('week') or public.can_change('orders')))
  with check ((select public.can_change('packing') or public.can_change('week') or public.can_change('orders')));
revoke all on public.freezer_pulls from anon;
grant select, insert, update, delete on public.freezer_pulls to authenticated;
grant all on public.freezer_pulls to service_role;

create trigger freezer_pulls_audit after insert or update or delete on public.freezer_pulls
  for each row execute function public.audit_row();

alter table public.packing_weights add column freezer_skipped_box_id uuid;
comment on column public.packing_weights.freezer_skipped_box_id is
  'Scan boxes: the older freezer box the labels said to pull, when this box was used instead (12/13/26). No link on purpose.';

-- The week's saved pulls, with each box as it is now. gone: out of the freezer,
-- and not by being packed on that order.
create or replace function public.freezer_pulls_for_week(p_week date)
returns table (
  order_id uuid, product_id text, box_id uuid, "position" int, gone boolean,
  box_product_id text, gtin text, serial text, lot text, pack_date date, added_on date,
  weight_lb numeric, qty numeric, qty_left numeric, count_in_box numeric
)
language sql
stable
set search_path = ''
as $$
  select f.order_id, f.product_id, f.box_id, f.position,
    b.qty_left <= 0 and not exists (
      select 1 from public.freezer_takes t
      join public.packing_weights w on w.id = t.packing_weight_id
      where t.box_id = b.id and w.order_id = f.order_id
    ),
    b.product_id, b.gtin, b.serial, b.lot, b.pack_date, b.added_on,
    b.weight_lb, b.qty, b.qty_left, b.count_in_box
  from public.freezer_pulls f
  join public.freezer_boxes b on b.id = f.box_id
  where f.week_id = p_week
  order by f.order_id, f.product_id, f.position;
$$;

-- Save the boxes for these lines, replacing what they had. A box on another
-- line moves to this one. p_lines: [{"order_id": "...", "product_id": "racks", "box_ids": ["...", "..."]}]
create or replace function public.save_freezer_pulls(p_week date, p_lines jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  l jsonb;
begin
  if not (public.can_change('packing') or public.can_change('week') or public.can_change('orders')) then
    raise exception 'You don''t have permission to save freezer pulls.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('freezer_pulls:' || p_week::text));
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    delete from public.freezer_pulls
      where order_id = (l ->> 'order_id')::uuid and product_id = l ->> 'product_id';
    delete from public.freezer_pulls
      where box_id in (select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(l -> 'box_ids', '[]'::jsonb)) x);
    insert into public.freezer_pulls (week_id, order_id, product_id, box_id, position)
    select p_week, (l ->> 'order_id')::uuid, l ->> 'product_id', (x.v #>> '{}')::uuid, x.ord::int
    from jsonb_array_elements(coalesce(l -> 'box_ids', '[]'::jsonb)) with ordinality as x(v, ord);
  end loop;
end;
$$;

-- Scan boxes: Chris used another freezer box than the one the labels named.
-- Kept on the box's packing record; the named box goes back to free stock.
create or replace function public.record_freezer_skip(p_client_id uuid, p_box_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not public.can_change('packing') then
    raise exception 'You don''t have permission to change packing.' using errcode = '42501';
  end if;
  update public.packing_weights set freezer_skipped_box_id = p_box_id where client_id = p_client_id;
  if not found then
    raise exception 'That box isn''t saved.' using errcode = 'P0002';
  end if;
  delete from public.freezer_pulls where box_id = p_box_id;
end;
$$;

revoke execute on function public.freezer_pulls_for_week(date) from public, anon;
revoke execute on function public.save_freezer_pulls(date, jsonb) from public, anon;
revoke execute on function public.record_freezer_skip(uuid, uuid) from public, anon;
grant execute on function public.freezer_pulls_for_week(date) to authenticated, service_role;
grant execute on function public.save_freezer_pulls(date, jsonb) to authenticated, service_role;
grant execute on function public.record_freezer_skip(uuid, uuid) to authenticated, service_role;
