-- Truck fuel: a weekly estimate on the P&L, and the real card charges in
-- their own log (Lucas, 12/29/26; SPEC 33). This file only adds: nothing on
-- the P&L changes until 20261231000300, which makes the switch.
--
-- * expense_categories.skip_no_processing: the line is $0 in a week marked
--   "No processing this week". Bills typed in for the week still count.
-- * fuel_charges: one row per card charge. NEVER part of the Weekly P&L, so
--   a closed week doesn't stop one being added or fixed.
-- * fuel_settings: one row, the date the comparison starts (blank: the first
--   week with both an estimate and a charge).
-- * delete_fuel_charge() keeps a copy in deleted_records first;
--   restore_fuel_charge() puts it back.
-- * Ask: ai.fuel_charges and ai.fuel_weeks.
--
-- Who: charges use the Truck runs area ("trucks"): Office and Billing change
-- them, Packing sees nothing. Whoever sees the Weekly P&L can read them.
-- Foreign keys: none (created_by is a plain id).
-- Undo: supabase/rollback/20261231000200_revert.sql

alter table public.expense_categories add column skip_no_processing boolean not null default false;
comment on column public.expense_categories.skip_no_processing is
  'The worked-out amount is $0 in a week marked No processing this week (weeks.no_processing). Entries typed in and adjustments still count.';

create table public.fuel_charges (
  id uuid primary key default gen_random_uuid(),
  charge_date date not null check (charge_date >= '2026-01-01'),
  -- Only the week was known when it was moved here; cleared when the date is fixed.
  date_approximate boolean not null default false,
  -- Negative: a refund.
  amount numeric(12, 2) not null check (amount <> 0),
  vehicle text not null default 'truck' check (vehicle in ('truck', 'other')),
  station text not null default '' check (length(station) <= 120),
  gallons numeric(8, 3) check (gallons is null or gallons > 0),
  -- Which card, never its number: four digits at most.
  card text not null default '' check (length(card) <= 40 and length(regexp_replace(card, '\D', '', 'g')) <= 4),
  note text not null default '' check (length(note) <= 500),
  -- One statement photo can be shared by several charges.
  receipt_bucket text not null default 'truck-files' check (receipt_bucket in ('truck-files', 'pnl-files')),
  receipt_path text,
  receipt_name text not null default '',
  created_by uuid default auth.uid(),
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index fuel_charges_date on public.fuel_charges (charge_date);
comment on table public.fuel_charges is
  'Real fuel charges on the credit cards, one row each. Never counted on the Weekly P&L (which uses a weekly estimate); compared with it on Truck fuel. vehicle other: left out of the comparison. Negative: a refund.';

create or replace function public.fuel_charges_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if current_setting('uvl.restoring', true) = 'on' then
    return new;
  end if;
  if new.charge_date > (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'The charge date can''t be in the future.' using errcode = '22008';
  end if;
  if tg_op = 'INSERT' then
    if auth.uid() is not null then
      new.created_by := auth.uid();
      new.created_by_name := coalesce((select display_name from public.profiles where id = auth.uid()), '');
      new.created_at := now();
    end if;
  else
    new.created_by := old.created_by;
    new.created_by_name := old.created_by_name;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;
revoke execute on function public.fuel_charges_stamp() from public, anon, authenticated;
create trigger fuel_charges_stamp before insert or update on public.fuel_charges
  for each row execute function public.fuel_charges_stamp();
create trigger fuel_charges_updated_at before update on public.fuel_charges
  for each row execute function public.set_updated_at();
create trigger fuel_charges_audit after insert or update or delete on public.fuel_charges
  for each row execute function public.audit_row();

alter table public.fuel_charges enable row level security;
create policy "fuel_charges: read" on public.fuel_charges for select to authenticated
  using ((select public.can_view('trucks')) or (select public.can_view('pnl')));
create policy "fuel_charges: add" on public.fuel_charges for insert to authenticated
  with check ((select public.can_change('trucks')));
create policy "fuel_charges: change" on public.fuel_charges for update to authenticated
  using ((select public.can_change('trucks'))) with check ((select public.can_change('trucks')));
-- No delete policy: delete_fuel_charge() keeps a copy first.
revoke all on public.fuel_charges from anon, authenticated;
grant select, insert, update on public.fuel_charges to authenticated;
grant all on public.fuel_charges to service_role;

create table public.fuel_settings (
  id boolean primary key default true check (id),
  start_date date check (start_date is null or start_date >= '2026-10-08'),
  updated_at timestamptz
);
comment on table public.fuel_settings is 'One row. start_date: the day the fuel comparison starts (its whole order week counts). Blank: the first week with both an estimate and a truck charge.';
insert into public.fuel_settings (id) values (true);
create trigger fuel_settings_updated_at before update on public.fuel_settings
  for each row execute function public.set_updated_at();
create trigger fuel_settings_audit after insert or update or delete on public.fuel_settings
  for each row execute function public.audit_row();
alter table public.fuel_settings enable row level security;
create policy "fuel_settings: read" on public.fuel_settings for select to authenticated using ((select public.can_view('pnl')));
create policy "fuel_settings: change" on public.fuel_settings for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.fuel_settings from anon, authenticated;
grant select, update on public.fuel_settings to authenticated;
grant all on public.fuel_settings to service_role;

alter publication supabase_realtime add table public.fuel_charges, public.fuel_settings;

-- ---------------------------------------------------------------------------
-- Delete with a copy first, and put back
-- ---------------------------------------------------------------------------
alter table public.deleted_records drop constraint deleted_records_entity_type_check;
alter table public.deleted_records add constraint deleted_records_entity_type_check
  check (entity_type in ('box', 'pl_note', 'fuel_charge', 'pnl_expense'));

create or replace function public.delete_fuel_charge(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  c public.fuel_charges;
  v_id uuid;
begin
  if auth.uid() is not null and not public.can_change('trucks') then
    raise exception 'You can''t change fuel charges.' using errcode = '42501';
  end if;
  select * into c from public.fuel_charges where id = p_id for update;
  if c.id is null then
    return null;
  end if;
  insert into public.deleted_records (deleted_by, deleted_by_name, entity_type, entity_key, summary,
                                      snapshot, restore_order, schema_version, context)
  values (auth.uid(), coalesce((select nullif(btrim(display_name), '') from public.profiles where id = auth.uid()), 'Back end'),
          'fuel_charge', c.id::text,
          concat_ws(' · ', 'Fuel charge', to_char(c.charge_date, 'FMMon FMDD, YYYY'), c.amount::text, nullif(c.station, '')),
          jsonb_build_object('fuel_charges', jsonb_build_array(to_jsonb(c))), '["fuel_charges"]'::jsonb, public.schema_version(),
          jsonb_build_object('charge_date', c.charge_date, 'amount', c.amount, 'entered_by', c.created_by_name))
  returning id into v_id;
  delete from public.fuel_charges where id = c.id;
  return v_id;
end;
$$;
revoke execute on function public.delete_fuel_charge(uuid) from public, anon;
grant execute on function public.delete_fuel_charge(uuid) to authenticated, service_role;

create or replace function public.restore_fuel_charge(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  d public.deleted_records;
  c public.fuel_charges;
begin
  select * into d from public.deleted_records where id = p_id and entity_type = 'fuel_charge' for update;
  if auth.uid() is not null and not (public.is_admin()
       or (public.can_change('trucks') and d.deleted_by = auth.uid() and d.deleted_at > now() - interval '5 minutes')) then
    raise exception 'Only an admin can put this charge back.' using errcode = '42501';
  end if;
  if d.id is null then
    raise exception 'There is no deleted fuel charge %.', p_id using errcode = 'P0002';
  end if;
  if d.restored_at is not null then
    raise exception 'This charge was already put back.' using errcode = 'P0001';
  end if;
  c := jsonb_populate_record(null::public.fuel_charges, d.snapshot -> 'fuel_charges' -> 0);
  perform set_config('uvl.restoring', 'on', true);
  insert into public.fuel_charges select c.*;
  perform set_config('uvl.restoring', '', true);
  update public.deleted_records set restored_at = now(), restored_by = auth.uid(),
    restored_by_name = coalesce((select display_name from public.profiles where id = auth.uid()), 'Back end')
  where id = d.id;
  return c.id;
end;
$$;
revoke execute on function public.restore_fuel_charge(uuid) from public, anon;
grant execute on function public.restore_fuel_charge(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Ask. fuel_weeks works the comparison out the same way as lib/calc/fuel.ts
-- (lib/db/fuel.db.test.ts checks that they agree).
-- ---------------------------------------------------------------------------
create or replace view ai.expense_categories as
  select id, name, group_name, method, income_base, base_category_ids, note, truck_part, delivery_kind,
         carrier, customer_ids, weight_basis, active, sort, skip_no_processing
  from public.expense_categories;

create view ai.fuel_charges as
  select id, charge_date, public.order_week(charge_date) as week_id, amount, vehicle, station, gallons, card, note,
         date_approximate, receipt_path is not null as has_receipt, created_by_name, created_at
  from public.fuel_charges;

create view ai.fuel_weeks as
  with cat as (
    select c.id, c.skip_no_processing from public.expense_categories c
    where c.truck_part = 'fuel' and c.method = 'fixed_weekly' order by c.active desc, c.sort limit 1
  ), truck as (
    select f.charge_date, public.order_week(f.charge_date) as week_id, f.amount from public.fuel_charges f where f.vehicle = 'truck'
  ), first_rate as (
    select min(r.effective_from) as d from public.expense_category_rates r join cat on cat.id = r.category_id
  ), span as (
    select coalesce((select public.order_week(s.start_date) from public.fuel_settings s where s.id),
                    (select min(t.week_id) from truck t, first_rate where t.week_id >= first_rate.d)) as from_week,
           (select max(t.charge_date) from truck t) as through_date
  ), wk as (
    select g::date as week_id, span.through_date
    from span, generate_series(span.from_week::timestamp, public.order_week(span.through_date)::timestamp, interval '7 days') g
  ), est as (
    select wk.week_id, wk.through_date, coalesce(w.no_processing, false) as no_processing, cw.week_id is not null as closed,
      case
        when cw.week_id is not null then coalesce((
          select (l -> 'calc' ->> '$big')::numeric / 100 from jsonb_array_elements(cw.snapshot -> 'p' -> 'categories') l
          where l ->> 'categoryId' = cat.id::text), 0)
        when coalesce(w.no_processing, false) and cat.skip_no_processing then 0
        else coalesce((
          select round(coalesce(sum((q ->> 'amount')::numeric) filter (where q ->> 'per' = 'week'), 0), 2)
               + round(coalesce(sum((q ->> 'amount')::numeric) filter (where q ->> 'per' = 'year'), 0) / 52, 2)
          from (select r.parts from public.expense_category_rates r
                where r.category_id = cat.id and r.effective_from <= wk.week_id
                order by r.effective_from desc limit 1) n, jsonb_array_elements(n.parts) q), 0)
      end as estimated
    from wk cross join cat
    left join public.weeks w on w.id = wk.week_id
    left join public.pnl_closed_weeks cw on cw.week_id = wk.week_id
  ), act as (
    select est.*, coalesce((select sum(t.amount) from truck t where t.week_id = est.week_id), 0) as actual from est
  )
  select week_id, no_processing, closed, estimated::numeric(12, 2) as estimated, actual::numeric(12, 2) as actual,
         (sum(estimated) over (order by week_id))::numeric(12, 2) as running_estimated,
         (sum(actual) over (order by week_id))::numeric(12, 2) as running_actual,
         through_date
  from act;
revoke all on ai.fuel_charges, ai.fuel_weeks from public, anon, authenticated, service_role;

insert into ai_private.view_areas (view_name, areas) values
  ('fuel_charges', '{trucks,pnl}'), ('fuel_weeks', '{pnl}');
select ai_private.sync_reader_grants();
