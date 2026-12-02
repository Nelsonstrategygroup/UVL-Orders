-- Undoes 20261205000100_parties_routes.sql. Ships to works from
-- consolidation_points and customers.ships_to_point_id again (both were kept
-- as they were). Route shipments go back to the distributor their route ends
-- at; parties, routes, week route changes and contacts are lost.

-- Ask assistant views.
delete from ai_private.view_areas where view_name in ('parties', 'party_roles', 'party_contacts', 'routes', 'route_legs', 'week_routes');
drop view if exists ai.parties, ai.party_roles, ai.party_contacts, ai.routes, ai.route_legs, ai.week_routes;
drop view if exists ai.customers;
create view ai.customers as
  select id, name, type, parent_customer_id, active, call_day, delivery_day, ships_to_point_id,
         bills_for_locations, lines_only_if_extra, notes, pallet_group_id
  from public.customers;
drop view if exists ai.shipments;
create view ai.shipments as
  select id, week_id, ship_to_customer_id, ship_to_point_id, ship_date from public.shipments;
select ai_private.sync_reader_grants();

-- Shipments back to distributors.
update public.shipments s
set ship_to_point_id = (
      select l.to_party_id from public.route_legs l where l.route_id = s.route_id order by l.leg_no desc limit 1),
    route_id = null
where s.route_id is not null;
-- Anything that pointed at a party that was never a distributor.
delete from public.shipments s
where s.ship_to_point_id is not null and not exists (select 1 from public.consolidation_points c where c.id = s.ship_to_point_id);
update public.truck_run_stops t set point_id = null
where t.point_id is not null and not exists (select 1 from public.consolidation_points c where c.id = t.point_id);

drop index if exists public.shipments_route_uq;
alter table public.shipments drop constraint shipments_one_ship_to;
alter table public.shipments drop column route_id;
alter table public.shipments add constraint shipments_one_ship_to check ((ship_to_customer_id is null) <> (ship_to_point_id is null));
alter table public.shipments drop constraint shipments_ship_to_point_id_fkey;
alter table public.shipments
  add constraint shipments_ship_to_point_id_fkey foreign key (ship_to_point_id) references public.consolidation_points (id) on delete cascade;
alter table public.truck_run_stops drop constraint truck_run_stops_point_id_fkey;
alter table public.truck_run_stops
  add constraint truck_run_stops_point_id_fkey foreign key (point_id) references public.consolidation_points (id) on delete set null;

-- start_pallet as in 20261026000200.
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
  v_status text := coalesce(nullif(p ->> 'status', ''), 'open');
  v_shipment uuid;
begin
  if not (public.can_change('packing') or public.can_change('week')) then
    raise exception 'You don''t have permission to start a pallet.' using errcode = '42501';
  end if;
  if v_id is null or v_week is null or v_tag = '' then
    raise exception 'A pallet needs an id, a week and a tag.' using errcode = '22023';
  end if;
  if (v_customer is null) = (v_point is null) then
    raise exception 'A pallet ships to one customer or one distributor.' using errcode = '22023';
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

  insert into public.pallets (id, week_id, tag, status) values (v_id, v_week, v_tag, v_status);
  insert into public.pallet_shipments (pallet_id, shipment_id) values (v_id, v_shipment);
  return jsonb_build_object('status', 'saved', 'id', v_id, 'shipment_id', v_shipment);
end;
$$;

drop function if exists public.set_route_leg_order(uuid, uuid[]);
drop function if exists public.route_for_party(uuid);
drop function if exists public.route_ship_date(uuid, date);
drop table if exists public.week_routes;
alter table public.customers drop column if exists route_id, drop column if exists party_id;
drop table if exists public.route_legs;
drop table if exists public.routes;
drop table if exists public.party_contacts;
drop table if exists public.party_roles;
drop table if exists public.parties;
