-- Undo 20261231000200_truck_fuel.sql (after 20261231000300_revert.sql).
-- Export fuel_charges first: every charge in the log goes with the table.
begin;
delete from ai_private.view_areas where view_name in ('fuel_charges', 'fuel_weeks');
drop view if exists ai.fuel_weeks, ai.fuel_charges, ai.expense_categories;
create view ai.expense_categories as
  select id, name, group_name, method, income_base, base_category_ids, note, truck_part, delivery_kind,
         carrier, customer_ids, weight_basis, active, sort
  from public.expense_categories;
revoke all on ai.expense_categories from public, anon, authenticated, service_role;
select ai_private.sync_reader_grants();
drop function if exists public.restore_fuel_charge(uuid), public.delete_fuel_charge(uuid);
drop table if exists public.fuel_charges, public.fuel_settings;
drop function if exists public.fuel_charges_stamp();
-- deleted_records keeps its rows and still allows the two new kinds.
alter table public.expense_categories drop column skip_no_processing;
commit;
