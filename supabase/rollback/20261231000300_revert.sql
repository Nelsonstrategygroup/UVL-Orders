-- Undo 20261231000300_truck_fuel_estimate.sql: fuel comes from truck runs and
-- adjustments again. Run before 20261231000200_revert.sql.
-- A voided adjustment can't be un-voided, so each one is added again as it was
-- (a new row, its reason saying so); the voided ones stay. Charges typed into
-- the log since are NOT put on the P&L.
begin;
select set_config('uvl.source', 'undo truck fuel estimate', true);
insert into public.pnl_adjustments (week_id, kind, line_key, side, label, amount, reason, attachment_path, attachment_name)
select week_id, kind, line_key, side, label, amount, reason || ' (put back; first entered by ' || created_by_name || ')', attachment_path, attachment_name
from public.pnl_adjustments where void_reason = 'Moved to Fuel charges. The P&L uses the weekly estimate (Lucas, 12/29/26)';
insert into public.pnl_expenses (id, entry_date, category_id, amount, note, created_by, created_at)
select (r ->> 'id')::uuid, (r ->> 'entry_date')::date, (r ->> 'category_id')::uuid, (r ->> 'amount')::numeric, r ->> 'note',
       (r ->> 'created_by')::uuid, (r ->> 'created_at')::timestamptz
from public.deleted_records d, jsonb_array_elements(d.snapshot -> 'pnl_expenses') r
where d.entity_type = 'pnl_expense' and d.restored_at is null;
update public.deleted_records set restored_at = now(), restored_by_name = 'Back end' where entity_type = 'pnl_expense' and restored_at is null;
delete from public.fuel_charges where note like 'Moved from the P&L, week of %';
delete from public.expense_category_rates where category_id in (select id from public.expense_categories where truck_part = 'fuel');
update public.expense_categories set name = 'Truck, fuel', method = 'per_truck_run' where truck_part = 'fuel';
update public.expense_categories set skip_no_processing = false;
update public.weeks set no_processing = false, no_processing_note = '' where id = '2026-11-23';
commit;
