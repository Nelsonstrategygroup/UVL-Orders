-- Parties and routes (Lucas, 12/2/26; plan in docs/shipping-documents-plan.md,
-- stage 1). Replaces Setup > Ships to with Setup > Routes.
--
-- 1. parties: one list of companies (name, short name, code, address, email
--    group, vendor number, color, notes), each with roles (party_roles:
--    customer, carrier, cross_dock, distributor, other; each role active or
--    not) and contacts (party_contacts).
--    - Plymouth Poultry and Corfini Gourmet move over from
--      consolidation_points WITH THE SAME IDS, so shipments and truck-run
--      stops that point at them stay right.
--    - Heritage (cross dock) and Peterson (carrier) are added.
--    - Each active top-level customer, and Windy River Livestock, gets a
--      party linked by customers.party_id (a store uses its chain's).
--      Corfini Gourmet's customer row links to the Corfini party (one
--      company: an inactive customer and an active carrier).
-- 2. routes + route_legs (legs in order: to-party, its role on the leg,
--    ship day, the P&L freight category whose rate applies; no rate is
--    stored here). customers.route_id is a location's default route (blank:
--    Direct). week_routes changes one location's route for one week, with a
--    note.
-- 3. Shipments: route_id. A shipment ships to a Direct location, a route, or
--    (shipments made before this) a distributor. Shipments of weeks whose
--    P&L isn't closed move from the distributor to its route. start_pallet()
--    takes a route_id; a distributor id sent by a phone still on the old
--    version is mapped to that party's route. A new pallet gets a ship date:
--    the route's first ship day that week, else the Tuesday after packing.
-- 4. shipments.ship_to_point_id and truck_run_stops.point_id now point at
--    parties (same ids). consolidation_points and customers.ships_to_point_id
--    stay, unused, until the cleanup after review.
-- 5. Ask assistant: views for the new tables; route_id and party_id on
--    ai.customers.
--
-- Changes no order, box, pallet, invoice or price. Foreign keys added
-- (none of these pairs had a link before): customers -> parties,
-- customers -> routes, party_roles/party_contacts -> parties,
-- route_legs -> routes, parties, expense_categories; week_routes -> weeks,
-- customers, routes; shipments -> routes. Moved: shipments ->
-- consolidation_points becomes shipments -> parties, truck_run_stops ->
-- consolidation_points becomes truck_run_stops -> parties.
--
-- Undo: supabase/rollback/20261205000100_revert.sql

-- ---------------------------------------------------------------------------
-- 1. Parties
-- ---------------------------------------------------------------------------
create table public.parties (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  short_name text not null default '',
  code text not null default '' check (code = '' or code ~ '^[A-Z0-9]{1,5}$'),
  address text not null default '',
  email_group text[] not null default '{}',
  vendor_number text not null default '',
  color text not null default '#3B5E27' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  notes text not null default '',
  active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
comment on table public.parties is
  'Companies UVL deals with: customers, carriers, cross docks, distributors, others billed for services (12/2/26). Roles in party_roles; contacts in party_contacts. Customer locations link by customers.party_id.';
comment on column public.parties.code is 'Short code, 1 to 5 capitals or digits (PP, CG, WIND). Unique when set.';
comment on column public.parties.email_group is 'Addresses that get this party''s documents by email (when email exists).';
comment on column public.parties.vendor_number is 'UVL''s vendor number with this company (PCC: 212689), for its invoices.';
create unique index parties_code_uq on public.parties (code) where code <> '';

create table public.party_roles (
  party_id uuid not null references public.parties (id) on delete cascade,
  role text not null check (role in ('customer', 'carrier', 'cross_dock', 'distributor', 'other')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  primary key (party_id, role)
);
comment on table public.party_roles is 'What a party is to UVL. A party can have several roles, each active or not (Corfini: inactive customer, active carrier).';

create table public.party_contacts (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.parties (id) on delete cascade,
  name text not null default '',
  phone text not null default '',
  email text not null default '',
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index party_contacts_party_idx on public.party_contacts (party_id);

alter table public.customers
  add column party_id uuid references public.parties (id) on delete set null;
comment on column public.customers.party_id is 'The company this customer is (a chain''s stores use the chain''s). 12/2/26.';

-- ---------------------------------------------------------------------------
-- 2. Routes
-- ---------------------------------------------------------------------------
create table public.routes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (btrim(name) <> ''),
  code text not null default '' check (code = '' or code ~ '^[A-Z0-9]{1,5}$'),
  short_name text not null default '',
  color text not null default '#3B5E27' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  sort int not null default 0,
  active boolean not null default true,
  note text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
comment on table public.routes is
  'A way boxes travel: legs in order (route_legs). A location with no route ships Direct. code is in the bill of lading number (3005-PP-1).';
create unique index routes_code_uq on public.routes (code) where code <> '';

create table public.route_legs (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes (id) on delete cascade,
  leg_no int not null check (leg_no > 0),
  to_party_id uuid not null references public.parties (id) on delete restrict,
  role text not null check (role in ('cross_dock', 'carrier', 'distributor')),
  -- The day it ships: a weekday, or days after packing Monday; neither: not set.
  ship_weekday text check (ship_weekday in ('Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday')),
  ship_days_after int check (ship_days_after between 0 and 13),
  -- The P&L freight category (P&L Setup) whose rate and basis apply. Blank: no freight.
  freight_category_id uuid references public.expense_categories (id) on delete set null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  unique (route_id, leg_no) deferrable initially immediate,
  check (ship_weekday is null or ship_days_after is null)
);
comment on table public.route_legs is
  'A route''s legs in order. The first starts at the ship-from. The rate comes from the freight category (P&L Setup), never stored here.';
create index route_legs_route_idx on public.route_legs (route_id);

alter table public.customers
  add column route_id uuid references public.routes (id) on delete set null;
comment on column public.customers.route_id is 'Default route (Setup > Routes). Blank: Direct. Replaces ships_to_point_id (12/2/26).';

create table public.week_routes (
  id uuid primary key default gen_random_uuid(),
  week_id date not null references public.weeks (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  -- Blank: Direct this week.
  route_id uuid references public.routes (id) on delete cascade,
  note text not null check (btrim(note) <> ''),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  unique (week_id, customer_id)
);
comment on table public.week_routes is 'A location''s route for one week only, with a note (Pallets page). Blank route: Direct that week.';

-- The route's ship date for a week: the first leg with a ship day.
create or replace function public.route_ship_date(p_route uuid, p_week date)
returns date
language sql
stable
set search_path = ''
as $$
  select p_week + case
      when l.ship_days_after is not null then l.ship_days_after
      else array_position(array['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], l.ship_weekday) - 1
    end
  from public.route_legs l
  where l.route_id = p_route and (l.ship_days_after is not null or l.ship_weekday is not null)
  order by l.leg_no
  limit 1;
$$;

-- The route that ends at a party (its last leg goes to it), for shipments
-- made before routes and for phones still sending a distributor.
create or replace function public.route_for_party(p_party uuid)
returns uuid
language sql
stable
set search_path = ''
as $$
  select r.id
  from public.routes r
  join lateral (select l.to_party_id from public.route_legs l where l.route_id = r.id order by l.leg_no desc limit 1) last on true
  where last.to_party_id = p_party
  order by r.active desc, r.sort, r.name
  limit 1;
$$;

-- Reorder a route's legs in one go (drag and drop, or the up and down buttons).
create or replace function public.set_route_leg_order(p_route uuid, p_legs uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (select count(*) from public.route_legs where route_id = p_route) <> coalesce(array_length(p_legs, 1), 0)
     or exists (select 1 from unnest(p_legs) x where not exists (select 1 from public.route_legs l where l.id = x and l.route_id = p_route)) then
    raise exception 'The list of legs doesn''t match the route. Reload and try again.' using errcode = '22023';
  end if;
  set constraints public.route_legs_route_id_leg_no_key deferred;
  update public.route_legs l set leg_no = o.n from unnest(p_legs) with ordinality as o(id, n) where l.id = o.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Triggers, RLS, grants
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['parties', 'party_roles', 'party_contacts', 'routes', 'route_legs', 'week_routes'] loop
    execute format('create trigger %1$s_updated_at before update on public.%1$s for each row execute function public.set_updated_at()', t);
    execute format('create trigger %1$s_audit after insert or update or delete on public.%1$s for each row execute function public.audit_row()', t);
    execute format('alter table public.%s enable row level security', t);
    execute format('revoke all on public.%s from anon', t);
    execute format('grant select, insert, update, delete on public.%s to authenticated', t);
    execute format('grant all on public.%s to service_role', t);
    execute format('alter publication supabase_realtime add table public.%s', t);
  end loop;
end $$;

-- Read: everyone who could read the distributors, plus truck runs, invoices and the P&L.
-- Change: Customers or Setup change (Setup > Routes).
create policy "parties: read" on public.parties for select to authenticated
  using ((select public.can_view_any(array['customers', 'calls', 'orders', 'week', 'cutsheet', 'packing', 'downloads', 'setup', 'trucks', 'invoices', 'pnl'])));
create policy "parties: change" on public.parties for all to authenticated
  using ((select public.can_change('customers') or public.can_change('setup')))
  with check ((select public.can_change('customers') or public.can_change('setup')));
create policy "party_roles: read" on public.party_roles for select to authenticated
  using ((select public.can_view_any(array['customers', 'calls', 'orders', 'week', 'cutsheet', 'packing', 'downloads', 'setup', 'trucks', 'invoices', 'pnl'])));
create policy "party_roles: change" on public.party_roles for all to authenticated
  using ((select public.can_change('customers') or public.can_change('setup')))
  with check ((select public.can_change('customers') or public.can_change('setup')));
create policy "party_contacts: read" on public.party_contacts for select to authenticated
  using ((select public.can_view_any(array['customers', 'calls', 'orders', 'week', 'cutsheet', 'packing', 'downloads', 'setup', 'trucks', 'invoices', 'pnl'])));
create policy "party_contacts: change" on public.party_contacts for all to authenticated
  using ((select public.can_change('customers') or public.can_change('setup')))
  with check ((select public.can_change('customers') or public.can_change('setup')));
create policy "routes: read" on public.routes for select to authenticated
  using ((select public.can_view_any(array['customers', 'calls', 'orders', 'week', 'cutsheet', 'packing', 'downloads', 'setup', 'trucks', 'invoices', 'pnl'])));
create policy "routes: change" on public.routes for all to authenticated
  using ((select public.can_change('customers') or public.can_change('setup')))
  with check ((select public.can_change('customers') or public.can_change('setup')));
create policy "route_legs: read" on public.route_legs for select to authenticated
  using ((select public.can_view_any(array['customers', 'calls', 'orders', 'week', 'cutsheet', 'packing', 'downloads', 'setup', 'trucks', 'invoices', 'pnl'])));
create policy "route_legs: change" on public.route_legs for all to authenticated
  using ((select public.can_change('customers') or public.can_change('setup')))
  with check ((select public.can_change('customers') or public.can_change('setup')));
-- A week's change: whoever plans pallets (Packing or This week change), like start_pallet.
create policy "week_routes: read" on public.week_routes for select to authenticated
  using ((select public.can_view_any(array['packing', 'orders', 'week', 'downloads', 'customers', 'invoices', 'pnl'])));
create policy "week_routes: change" on public.week_routes for all to authenticated
  using ((select public.can_change('packing') or public.can_change('week')))
  with check ((select public.can_change('packing') or public.can_change('week')));

revoke all on function public.route_ship_date(uuid, date) from public, anon;
grant execute on function public.route_ship_date(uuid, date) to authenticated, service_role;
revoke all on function public.route_for_party(uuid) from public, anon;
grant execute on function public.route_for_party(uuid) to authenticated, service_role;
revoke all on function public.set_route_leg_order(uuid, uuid[]) from public, anon;
grant execute on function public.set_route_leg_order(uuid, uuid[]) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Starting data
-- ---------------------------------------------------------------------------
do $$
declare
  v_ply uuid := (select id from public.consolidation_points where name = 'Plymouth Poultry' limit 1);
  v_cor uuid := (select id from public.consolidation_points where name = 'Corfini Gourmet' limit 1);
  v_her uuid;
  v_pet uuid;
  v_route_ply uuid;
  v_route_cor uuid;
  c record;
  v_party uuid;
  v_code text;
begin
  perform set_config('uvl.source', 'parties and routes (Lucas 12/2/26)', true);

  -- Distributors become parties, same ids.
  insert into public.parties (id, name, short_name, code, color, notes, active)
  select id, name, short_name, code, color, note, active from public.consolidation_points;
  insert into public.party_roles (party_id, role)
  select id, 'distributor' from public.consolidation_points where id is distinct from v_cor;
  if v_cor is not null then
    insert into public.party_roles (party_id, role, active) values (v_cor, 'carrier', true), (v_cor, 'customer', false);
    update public.customers set party_id = v_cor where name = 'Corfini Gourmet' and parent_customer_id is null;
  end if;

  insert into public.parties (name, short_name, code) values ('Heritage', 'Heritage', 'HER') returning id into v_her;
  insert into public.party_roles (party_id, role) values (v_her, 'cross_dock');
  insert into public.parties (name, short_name, code) values ('Peterson', 'Peterson', 'PET') returning id into v_pet;
  insert into public.party_roles (party_id, role) values (v_pet, 'carrier');

  -- A party for each active top-level customer, and Windy River Livestock.
  for c in
    select cu.id, cu.name, cu.active, b.invoice_code
    from public.customers cu
    left join public.customer_billing b on b.customer_id = cu.id
    where cu.parent_customer_id is null and cu.party_id is null
      and (cu.active or cu.name = 'Windy River Livestock')
    order by cu.name
  loop
    v_code := case
      when c.name = 'PCC' then 'PCC'
      when c.name = 'Windy River Livestock' then 'WIND'
      when c.invoice_code ~ '^[A-Z0-9]{1,5}$' then c.invoice_code
      else ''
    end;
    if v_code <> '' and exists (select 1 from public.parties where code = v_code) then v_code := ''; end if;
    insert into public.parties (name, short_name, code, vendor_number, active)
    values (
      case when c.name = 'PCC' then 'PCC Community Markets' else c.name end,
      c.name,
      v_code,
      case when c.name = 'PCC' then '212689' else '' end,
      true
    )
    returning id into v_party;
    insert into public.party_roles (party_id, role, active) values (v_party, 'customer', c.active);
    if c.name = 'Windy River Livestock' then
      insert into public.party_roles (party_id, role) values (v_party, 'other');
    end if;
    update public.customers set party_id = v_party where id = c.id;
  end loop;

  -- Starting routes. Rates stay in P&L Setup's freight categories.
  if v_ply is not null then
    insert into public.routes (name, code, short_name, color, sort)
    select 'Plymouth', 'PP', 'Plymouth', color, 1 from public.consolidation_points where id = v_ply
    returning id into v_route_ply;
    insert into public.route_legs (route_id, leg_no, to_party_id, role, ship_weekday, freight_category_id) values
      (v_route_ply, 1, v_her, 'cross_dock', 'Tuesday', (select id from public.expense_categories where name = 'Freight, Heritage cross-dock')),
      (v_route_ply, 2, v_pet, 'carrier', 'Tuesday', (select id from public.expense_categories where name = 'Freight, Petersons to Plymouth')),
      (v_route_ply, 3, v_ply, 'distributor', null, (select id from public.expense_categories where name = 'Freight, Plymouth'));
    update public.customers set route_id = v_route_ply where ships_to_point_id = v_ply;
  end if;
  if v_cor is not null then
    insert into public.routes (name, code, short_name, color, sort)
    select 'Corfini', 'CG', 'Corfini', color, 2 from public.consolidation_points where id = v_cor
    returning id into v_route_cor;
    insert into public.route_legs (route_id, leg_no, to_party_id, role, ship_weekday) values
      (v_route_cor, 1, v_cor, 'carrier', 'Tuesday');
    update public.customers set route_id = v_route_cor where ships_to_point_id = v_cor;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3 and 4. Shipments by route; foreign keys to parties
-- ---------------------------------------------------------------------------
alter table public.shipments drop constraint if exists shipments_ship_to_point_id_fkey;
alter table public.shipments
  add constraint shipments_ship_to_point_id_fkey foreign key (ship_to_point_id) references public.parties (id) on delete cascade;
alter table public.truck_run_stops drop constraint if exists truck_run_stops_point_id_fkey;
alter table public.truck_run_stops
  add constraint truck_run_stops_point_id_fkey foreign key (point_id) references public.parties (id) on delete set null;

alter table public.shipments
  add column route_id uuid references public.routes (id) on delete cascade;
comment on column public.shipments.route_id is 'The route this shipment travels (12/2/26). Shipments from before routes keep ship_to_point_id.';
alter table public.shipments drop constraint shipments_one_ship_to;
alter table public.shipments add constraint shipments_one_ship_to
  check (num_nonnulls(ship_to_customer_id, ship_to_point_id, route_id) = 1);
create unique index shipments_route_uq on public.shipments (week_id, route_id, coalesce(ship_date, 'infinity'::date))
  where route_id is not null;

-- Open weeks' distributor shipments move to the route that ends there. Closed weeks are left as they were.
update public.shipments s
set route_id = public.route_for_party(s.ship_to_point_id), ship_to_point_id = null
where s.ship_to_point_id is not null
  and public.route_for_party(s.ship_to_point_id) is not null
  and not public.week_is_closed(s.week_id);

create or replace function public.start_pallet(p jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid := (p ->> 'id')::uuid;
  v_week date := (p ->> 'week_id')::date;
  v_tag text := btrim(coalesce(p ->> 'tag', ''));
  v_customer uuid := nullif(p ->> 'ship_to_customer_id', '')::uuid;
  v_point uuid := nullif(p ->> 'ship_to_point_id', '')::uuid;
  v_route uuid := nullif(p ->> 'route_id', '')::uuid;
  v_status text := coalesce(nullif(p ->> 'status', ''), 'open');
  v_shipment uuid;
  v_ship_date date;
begin
  if not (public.can_change('packing') or public.can_change('week')) then
    raise exception 'You don''t have permission to start a pallet.' using errcode = '42501';
  end if;
  if v_id is null or v_week is null or v_tag = '' then
    raise exception 'A pallet needs an id, a week and a tag.' using errcode = '22023';
  end if;
  -- A phone on the old version sends the distributor: use the route that ends there.
  if v_route is null and v_point is not null then
    v_route := public.route_for_party(v_point);
    if v_route is not null then v_point := null; end if;
  end if;
  if num_nonnulls(v_customer, v_point, v_route) <> 1 then
    raise exception 'A pallet ships to one customer or on one route.' using errcode = '22023';
  end if;
  if exists (select 1 from public.pallets where id = v_id) then
    return jsonb_build_object('status', 'already', 'id', v_id);
  end if;

  if v_customer is not null then
    select id into v_shipment from public.shipments
    where week_id = v_week and ship_to_customer_id = v_customer and ship_date is null;
    if v_shipment is null then
      insert into public.shipments (week_id, ship_to_customer_id) values (v_week, v_customer)
      on conflict do nothing returning id into v_shipment;
      if v_shipment is null then
        select id into v_shipment from public.shipments
        where week_id = v_week and ship_to_customer_id = v_customer and ship_date is null;
      end if;
    end if;
  elsif v_route is not null then
    select id into v_shipment from public.shipments
    where week_id = v_week and route_id = v_route and ship_date is null;
    if v_shipment is null then
      insert into public.shipments (week_id, route_id) values (v_week, v_route)
      on conflict do nothing returning id into v_shipment;
      if v_shipment is null then
        select id into v_shipment from public.shipments
        where week_id = v_week and route_id = v_route and ship_date is null;
      end if;
    end if;
    v_ship_date := public.route_ship_date(v_route, v_week);
  else
    select id into v_shipment from public.shipments
    where week_id = v_week and ship_to_point_id = v_point and ship_date is null;
    if v_shipment is null then
      insert into public.shipments (week_id, ship_to_point_id) values (v_week, v_point)
      on conflict do nothing returning id into v_shipment;
      if v_shipment is null then
        select id into v_shipment from public.shipments
        where week_id = v_week and ship_to_point_id = v_point and ship_date is null;
      end if;
    end if;
  end if;

  -- Another pallet this week with the same tag (two phones, offline): saved, and flagged.
  if exists (select 1 from public.pallets where week_id = v_week and upper(btrim(tag)) = upper(v_tag)) then
    insert into public.packing_conflicts (kind, message, details)
    values ('pallet-tag', format('Two pallets this week are tagged %s. Check which boxes are on which.', v_tag), p);
  end if;

  -- Its ship date: the route's ship day this week, else the Tuesday after packing (editable on Pallets).
  insert into public.pallets (id, week_id, tag, status, ship_date)
  values (v_id, v_week, v_tag, v_status, coalesce(v_ship_date, v_week + 1));
  insert into public.pallet_shipments (pallet_id, shipment_id) values (v_id, v_shipment);
  return jsonb_build_object('status', 'saved', 'id', v_id, 'shipment_id', v_shipment);
end;
$$;
revoke all on function public.start_pallet(jsonb) from public, anon;
grant execute on function public.start_pallet(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Ask assistant
-- ---------------------------------------------------------------------------
create or replace view ai.customers as
  select id, name, type, parent_customer_id, active, call_day, delivery_day, ships_to_point_id,
         bills_for_locations, lines_only_if_extra, notes, pallet_group_id, route_id, party_id
  from public.customers;
create view ai.parties as
  select id, name, short_name, code, address, vendor_number, notes, active from public.parties;
create view ai.party_roles as select party_id, role, active from public.party_roles;
create view ai.party_contacts as select id, party_id, name, phone, email, sort from public.party_contacts;
create view ai.routes as select id, name, code, short_name, sort, active, note from public.routes;
create view ai.route_legs as
  select id, route_id, leg_no, to_party_id, role, ship_weekday, ship_days_after, freight_category_id, note from public.route_legs;
create view ai.week_routes as select id, week_id, customer_id, route_id, note, created_at from public.week_routes;
create or replace view ai.shipments as
  select id, week_id, ship_to_customer_id, ship_to_point_id, ship_date, route_id from public.shipments;
insert into ai_private.view_areas (view_name, areas) values
  ('parties', '{customers,calls,orders,week,cutsheet,packing,downloads,setup,trucks,invoices,pnl}'),
  ('party_roles', '{customers,calls,orders,week,cutsheet,packing,downloads,setup,trucks,invoices,pnl}'),
  ('party_contacts', '{customers,calls,orders,week,cutsheet,packing,downloads,setup,trucks,invoices,pnl}'),
  ('routes', '{customers,calls,orders,week,cutsheet,packing,downloads,setup,trucks,invoices,pnl}'),
  ('route_legs', '{customers,calls,orders,week,cutsheet,packing,downloads,setup,trucks,invoices,pnl}'),
  ('week_routes', '{packing,orders,week,downloads,customers,invoices,pnl}')
on conflict do nothing;
select ai_private.sync_reader_grants();
