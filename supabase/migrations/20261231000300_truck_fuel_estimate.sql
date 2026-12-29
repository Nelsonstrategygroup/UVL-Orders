-- The switch (Lucas, 12/29/26; SPEC 33): the P&L's truck fuel becomes a $175
-- weekly estimate, and Adele's fuel moves to the charges log. All in one
-- transaction, so the P&L never counts both or neither.
--
-- 1. "Truck, fuel" becomes "Truck fuel (estimate)", fixed weekly, $175 from
--    10/8/26 (the first week is packing Monday 10/12).
-- 2. Every truck cost line is $0 in a week marked No processing: driver pay,
--    payroll taxes, fuel, maintenance, insurance, depreciation.
-- 3. Adele's nine adjustments (12/9/26) are voided, never deleted. The real
--    charges, read off the statement photos attached to them, go in
--    fuel_charges with the statement's dates, Adele's name and the photos.
--    Three of the nine are one $289.00 charge (typed as a minus, then fixed);
--    $336.94 and $308.66 are two charges each; $175.09 is $175.00 on the
--    statement. Nine charges, $1,766.22.
-- 4. Lucas's three $175 entries under Other are removed, each with a copy in
--    deleted_records first.
-- 5. The week of Nov 23 (Thanksgiving) is marked No processing.
--
-- Stops, changing nothing, if a week is Reviewed or Closed, or if the fuel
-- entries aren't exactly the ones listed here. On a database without them
-- (tests, a fresh copy) only 1 and 2 apply.
-- Undo: supabase/rollback/20261231000300_revert.sql

do $$
declare
  v_fuel uuid;
  v_key text;
  v_n int;
  v_bad int;
begin
  perform set_config('uvl.source', 'truck fuel estimate (Lucas 12/29/26)', true);

  if exists (select 1 from public.pnl_closed_weeks) or exists (select 1 from public.pnl_week_reviews) then
    raise exception 'A week is Reviewed or Closed. Ask Lucas before changing its fuel.';
  end if;

  select id into strict v_fuel from public.expense_categories where truck_part = 'fuel';
  v_key := 'category:' || v_fuel::text;

  -- 1 and 2
  update public.expense_categories
  set name = 'Truck fuel (estimate)', method = 'fixed_weekly'
  where id = v_fuel;
  insert into public.expense_category_rates (category_id, effective_from, parts, note)
  values (v_fuel, '2026-10-08', '[{"label": "Weekly estimate", "amount": 175, "per": "week"}]', 'Estimate, $175 a week (Lucas, 12/29/26)');
  update public.expense_categories set skip_no_processing = true
  where delivery_kind = 'truck' and method <> 'entered';
  update public.expense_categories set skip_no_processing = true
  where name in ('Truck, driver pay', 'Truck, payroll taxes: SAIF', 'Truck, payroll taxes: FICA', 'Truck, insurance', 'Truck, depreciation');

  -- 3
  create temp table moving (adj uuid, was numeric, charge_date date, amount numeric, station text, card text) on commit drop;
  insert into moving values
    ('22db9b55-bb41-4341-852d-231927f24bc8', 289,    '2026-10-08', 289.00, 'ONE9, Albany', '4462'),
    ('d2e307d8-87f8-42e9-b1fa-e4a061a23467', -289,   null, null, null, null),
    ('f6f9e1f0-3216-41b1-83b9-100f4a54f563', 289,    null, null, null, null),
    ('9912bd40-9015-4bd0-98a1-7d83c1a41a80', 306.62, '2026-10-14', 306.62, 'ONE9, Albany', '4462'),
    ('4deef490-4fcf-41b9-9676-522e4da0c691', 175,    '2026-10-27', 175.00, 'ARCO, Coburg', '0535'),
    ('80469e82-6815-4142-9275-9f48ae379d8d', 175,    '2026-11-03', 175.00, 'ARCO, Coburg', '0535'),
    ('08d53198-3b0d-4770-b489-978c86fe9014', 175.09, '2026-11-10', 175.00, 'ARCO, Coburg', '0535'),
    ('27e311da-3b57-4f9f-8939-43b7795265a2', 336.94, '2026-11-17', 161.94, 'ARCO, Coburg', '0535'),
    ('27e311da-3b57-4f9f-8939-43b7795265a2', 336.94, '2026-11-17', 175.00, 'ARCO, Coburg', '0535'),
    ('2ff6564e-6ee3-4ab2-b3f5-07034229d0b4', 308.66, '2026-12-01', 133.66, 'Marathon, Albany', '0535'),
    ('2ff6564e-6ee3-4ab2-b3f5-07034229d0b4', 308.66, '2026-12-01', 175.00, 'Marathon, Albany', '0535');

  select count(*), count(*) filter (where not exists (select 1 from moving m where m.adj = a.id and m.was = a.amount))
  into v_n, v_bad
  from public.pnl_adjustments a where a.line_key = v_key and a.voided_at is null;
  if v_n > 0 then
    if v_n <> 9 or v_bad > 0 then
      raise exception 'Truck fuel has % adjustments, % not on the list. Look at them before moving any.', v_n, v_bad;
    end if;
    insert into public.fuel_charges (charge_date, amount, station, card, note, receipt_bucket, receipt_path, receipt_name,
                                     created_by, created_by_name, created_at)
    select m.charge_date, m.amount, m.station, m.card,
           'Moved from the P&L, week of ' || to_char(a.week_id, 'FMMon FMDD')
             || case when a.amount = 175.09 then '. Typed there as $175.09; the statement says $175.00' else '' end,
           'pnl-files', a.attachment_path, a.attachment_name, a.created_by, a.created_by_name, a.created_at
    from moving m join public.pnl_adjustments a on a.id = m.adj
    where m.charge_date is not null;
    update public.pnl_adjustments
    set voided_at = now(), void_reason = 'Moved to Fuel charges. The P&L uses the weekly estimate (Lucas, 12/29/26)'
    where line_key = v_key and voided_at is null;
  end if;
  drop table moving;

  -- 4
  select count(*), count(*) filter (where e.id not in ('348add2f-4c26-41ab-ac76-ddcd2f574d73', '1b6f8234-9da5-4987-b6f6-aadc2202e681',
                                                       '549ae1d3-5fc3-436e-9f1a-d313ef00774e') or e.amount <> 175
                                      or exists (select 1 from public.pnl_expense_files f where f.expense_id = e.id))
  into v_n, v_bad
  from public.pnl_expenses e where e.category_id = v_fuel or e.note ilike '%fuel%';
  if v_n > 0 then
    if v_n <> 3 or v_bad > 0 then
      raise exception 'There are % fuel expense entries, % not on the list. Look at them before removing any.', v_n, v_bad;
    end if;
    insert into public.deleted_records (deleted_by_name, reason, entity_type, entity_key, summary, snapshot, restore_order, schema_version, context)
    select 'Back end', 'The $175 fuel estimate is now set in P&L Setup (Lucas, 12/29/26)', 'pnl_expense', e.id::text,
           'Expense · Other · ' || to_char(e.entry_date, 'FMMon FMDD, YYYY') || ' · ' || e.amount::text,
           jsonb_build_object('pnl_expenses', jsonb_build_array(to_jsonb(e))), '["pnl_expenses"]'::jsonb, public.schema_version(),
           jsonb_build_object('week_id', e.week_id, 'amount', e.amount)
    from public.pnl_expenses e where e.note ilike '%fuel%';
    delete from public.pnl_expenses where note ilike '%fuel%';
  end if;

  -- 5
  update public.weeks set no_processing = true, no_processing_note = 'Thanksgiving'
  where id = '2026-11-23' and not no_processing;

  perform set_config('uvl.source', '', true);
end $$;
