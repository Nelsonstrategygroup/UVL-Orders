-- Deleted records and restore (Lucas, 12/7/26).
--
-- A box scanned by mistake (Emerson's Short Loin, serial 2634110123, week of
-- Dec 7) had to go as if it was never scanned. Deletes must never lose
-- information, so nothing is deleted without a full copy first:
--
-- - deleted_records: one row per delete. `snapshot` holds every deleted row,
--   grouped by table name, exactly as stored (to_jsonb of the row: ids,
--   foreign keys, timestamps, created_by). `restore_order` lists the tables
--   in the order to put them back, parents first. Never deleted; only the
--   restore columns ever change. Admins read it; nobody writes it directly.
-- - delete_box(): snapshot + delete in one transaction (packing role and
--   admins). Refuses a box that came out of the freezer (use the freezer)
--   and a box on a finalized invoice.
-- - restore_deleted_record(): puts the rows back with their original ids,
--   or refuses and names the row that's the problem.
-- - restored_boxes(): the week's restored boxes, for "Restored · name, time"
--   on Packing (packers can't read deleted_records).
-- - stamp_packing_weight() and packing_weights_counts_as() leave a restored
--   row as it was (uvl.restoring = 'on'); otherwise unchanged.
--
-- No foreign keys from deleted_records (it must outlive what it points to,
-- and a second link to profiles would break API embeds; see 20261026000300).
--
-- Undo: supabase/rollback/20261207000100_revert.sql

create table public.deleted_records (
  id uuid primary key default gen_random_uuid(),
  deleted_at timestamptz not null default now(),
  deleted_by uuid,
  deleted_by_name text not null default '',
  reason text,
  entity_type text not null check (entity_type in ('box')),
  entity_key text not null,
  summary text not null,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  restore_order jsonb not null check (jsonb_typeof(restore_order) = 'array'),
  schema_version text not null,
  -- For people and the app: customer, order, week, pallet tag, invoice number
  -- at the time. Never used to restore.
  context jsonb not null default '{}'::jsonb,
  restored_at timestamptz,
  restored_by uuid,
  restored_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);

comment on table public.deleted_records is
  'A full copy of every row a delete removed, so it can be put back (restore_deleted_record). Never deleted. See SPEC "Deleted records and restore".';
comment on column public.deleted_records.snapshot is
  'Every deleted row, by table name: {"packing_weights": [{...every column as stored...}]}.';
comment on column public.deleted_records.restore_order is
  'Table names in the order to re-insert them, parents first.';
comment on column public.deleted_records.schema_version is
  'The newest migration applied when the delete happened.';

create index deleted_records_key on public.deleted_records (entity_type, entity_key);
create index deleted_records_at on public.deleted_records (deleted_at desc);

create trigger deleted_records_updated_at before update on public.deleted_records
  for each row execute function public.set_updated_at();
create trigger deleted_records_audit after insert or update or delete on public.deleted_records
  for each row execute function public.audit_row();

-- Never deleted, and only the restore columns change.
create or replace function public.deleted_records_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Deleted records are never deleted.' using errcode = '42501';
  end if;
  if (to_jsonb(new) - array['restored_at', 'restored_by', 'restored_by_name', 'updated_at'])
     is distinct from (to_jsonb(old) - array['restored_at', 'restored_by', 'restored_by_name', 'updated_at']) then
    raise exception 'Only the restore columns of a deleted record can change.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger deleted_records_guard before update or delete on public.deleted_records
  for each row execute function public.deleted_records_guard();

create or replace function public.deleted_records_no_truncate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Deleted records are never deleted.' using errcode = '42501';
end;
$$;

create trigger deleted_records_no_truncate before truncate on public.deleted_records
  for each statement execute function public.deleted_records_no_truncate();

alter table public.deleted_records enable row level security;
create policy deleted_records_admin_read on public.deleted_records
  for select to authenticated using (public.is_admin());
-- No insert, update or delete policies: only the functions below write it.
revoke all on public.deleted_records from anon;
revoke insert, update, delete, truncate on public.deleted_records from authenticated;
grant select on public.deleted_records to authenticated;

-- The newest migration applied (supabase_migrations exists on Supabase only).
create or replace function public.schema_version()
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v text;
begin
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    execute 'select version || coalesce(''_'' || name, '''') from supabase_migrations.schema_migrations order by version desc limit 1'
      into v;
  end if;
  return coalesce(v, '20261207000100_deleted_records');
end;
$$;

revoke execute on function public.schema_version() from public, anon;

-- A restored row stays exactly as it was stored. ------------------------------

create or replace function public.stamp_packing_weight()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_setting('uvl.restoring', true) = 'on' then return new; end if;
  new.created_by := coalesce(auth.uid(), new.created_by);
  return new;
end;
$$;

create or replace function public.packing_weights_counts_as()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text;
  v_target text;
  v_fills text;
  v_was text := case when tg_op = 'UPDATE' then old.product_id end;
begin
  if current_setting('uvl.restoring', true) = 'on' then return new; end if;
  if new.correction_reason is not null then return new; end if;

  -- Someone set the product outright: that's the box's product now.
  v_label := case
    when tg_op = 'UPDATE' and new.product_id is distinct from old.product_id then new.product_id
    else coalesce(new.label_product_id, new.product_id)
  end;
  select fills_product_id into v_fills from public.products where id = v_label;
  if v_fills is null and new.label_product_id is null then return new; end if;

  v_target := public.box_counts_as(new.order_id, v_label, new.id);
  new.product_id := v_target;
  new.label_product_id := nullif(v_label, v_target);

  if new.order_id is not null then
    new.off_order := not public.box_on_order(new.order_id, v_target);
    if not new.off_order then
      new.extra_ok_by := null;
      new.extra_ok_at := null;
    end if;
    -- Now in another product's row: the next free box there, if its place is taken.
    if v_target is distinct from v_was and new.slot is not null and exists (
      select 1 from public.packing_weights w
      where w.order_id = new.order_id and w.product_id = v_target and w.slot = new.slot and w.id is distinct from new.id
    ) then
      select coalesce(max(w.slot), 0) + 1 into new.slot
      from public.packing_weights w
      where w.order_id = new.order_id and w.product_id = v_target and w.id is distinct from new.id;
      new.label_no := null;
    end if;
  end if;
  return new;
end;
$$;

-- Delete a box: full copy first, then the delete, in one transaction. ----------

create or replace function public.delete_box(p_box uuid default null, p_client_id uuid default null, p_reason text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  w public.packing_weights;
  v_conflicts jsonb;
  v_snapshot jsonb;
  v_order jsonb := '["packing_weights"]'::jsonb;
  v_customer text;
  v_customer_id uuid;
  v_week date;
  v_inv text;
  v_tag text;
  v_product text;
  v_summary text;
  v_name text;
  v_id uuid;
begin
  -- Admins and packers; the back end (no signed-in person: service role, SQL).
  if auth.uid() is not null and not (public.is_admin() or public.can_change('packing')) then
    raise exception 'You don''t have permission to delete boxes.' using errcode = '42501';
  end if;

  select * into w from public.packing_weights
  where (p_box is not null and id = p_box) or (p_box is null and p_client_id is not null and client_id = p_client_id)
  for update;
  if w.id is null then
    return null; -- already gone
  end if;

  -- A box from the freezer goes back through the freezer, not here.
  if exists (select 1 from public.freezer_takes t where t.packing_weight_id = w.id)
     or (w.gtin is not null and w.serial is not null
         and exists (select 1 from public.freezer_boxes b where b.gtin = w.gtin and b.serial = w.serial)) then
    raise exception 'This box came out of the freezer. Use the freezer to put it back.' using errcode = 'P0001';
  end if;

  select o.customer_id, o.week_id, c.name into v_customer_id, v_week, v_customer
  from public.orders o join public.customers c on c.id = o.customer_id
  where o.id = w.order_id;
  v_week := coalesce(v_week, w.week_id);

  if exists (select 1 from public.invoice_boxes ib join public.invoices i on i.id = ib.invoice_id
             where ib.box_id = w.id and i.status <> 'void')
     or (v_customer_id is not null and exists (
           select 1 from public.invoices i
           where i.week_id = v_week and i.customer_id = v_customer_id and i.sale_no is null
             and i.status in ('finalized', 'sent'))) then
    raise exception 'This store''s invoice is finalized. Reopen the invoice first.' using errcode = 'P0001';
  end if;

  -- Rows that point to the box: conflicts flagged for it.
  select jsonb_agg(to_jsonb(c) order by c.created_at) into v_conflicts
  from public.packing_conflicts c
  where (w.client_id is not null and c.client_id = w.client_id)
     or (w.gtin is not null and w.serial is not null and c.gtin = w.gtin and c.serial = w.serial);

  v_snapshot := jsonb_build_object('packing_weights', jsonb_build_array(to_jsonb(w)));
  if v_conflicts is not null then
    v_snapshot := v_snapshot || jsonb_build_object('packing_conflicts', v_conflicts);
    v_order := v_order || '["packing_conflicts"]'::jsonb;
  end if;

  select wk.invoice_number::text into v_inv from public.weeks wk where wk.id = v_week;
  select p.tag into v_tag from public.pallets p where p.id = w.pallet_id;
  select p.name into v_product from public.products p where p.id = w.product_id;
  v_summary := concat_ws(' · ',
    coalesce(v_product, w.product_id),
    trim_scale(w.weight)::text || ' lb',
    coalesce(v_customer, 'Not assigned'),
    case when v_inv is not null then 'Inv ' || v_inv
         when v_week is not null then 'Week of ' || to_char(v_week, 'FMMon FMDD') end,
    nullif(v_tag, ''));

  select coalesce(nullif(btrim(pr.display_name), ''), 'Someone') into v_name from public.profiles pr where pr.id = auth.uid();

  insert into public.deleted_records (deleted_by, deleted_by_name, reason, entity_type, entity_key, summary,
                                      snapshot, restore_order, schema_version, context)
  values (auth.uid(), coalesce(v_name, 'Back end'), nullif(btrim(coalesce(p_reason, '')), ''), 'box',
          coalesce(w.serial, case when w.label_no is not null then 'label ' || w.label_no end, w.id::text),
          v_summary, v_snapshot, v_order, public.schema_version(),
          jsonb_build_object('box_id', w.id, 'customer', v_customer, 'customer_id', v_customer_id, 'order_id', w.order_id,
                             'week_id', v_week, 'invoice_number', v_inv, 'pallet_tag', v_tag, 'product', v_product))
  returning id into v_id;

  perform set_config('uvl.source', 'deleted (Delete scan)', true);
  if v_conflicts is not null then
    delete from public.packing_conflicts c
    where c.id in (select (x ->> 'id')::uuid from jsonb_array_elements(v_conflicts) x);
  end if;
  delete from public.packing_weights where id = w.id;
  perform set_config('uvl.source', '', true);
  return v_id;
end;
$$;

revoke execute on function public.delete_box(uuid, uuid, text) from public, anon;
grant execute on function public.delete_box(uuid, uuid, text) to authenticated, service_role;

-- Put a delete back, exactly. -------------------------------------------------

create or replace function public.restore_deleted_record(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  d public.deleted_records;
  v_tbl text;
  v_row jsonb;
  v_cols text[];
  v_missing text[];
  v_extra text[];
  v_collist text;
  v_label text;
  v_week date;
  v_fk record;
  v_ref text;
  v_now jsonb;
  v_name text;
  v_n int := 0;
  v_what text;
begin
  select * into d from public.deleted_records where id = p_id for update;
  if d.id is null then
    raise exception 'There is no deleted record %.', p_id using errcode = 'P0002';
  end if;
  -- Admins; the person who deleted it, for a few minutes (Undo); the back end.
  if auth.uid() is not null and not (
       public.is_admin()
       or (d.deleted_by = auth.uid() and d.deleted_at > now() - interval '5 minutes' and public.can_change('packing'))) then
    raise exception 'Only an admin can restore this. Ask an admin to use Deleted boxes.' using errcode = '42501';
  end if;
  if d.restored_at is not null then
    raise exception 'This was already put back by % on %.', coalesce(nullif(d.restored_by_name, ''), 'someone'),
      to_char(d.restored_at at time zone 'America/Los_Angeles', 'FMMon FMDD at FMHH12:MI AM') using errcode = 'P0001';
  end if;

  -- Check everything first; nothing is written until every row passes.
  for v_tbl in select jsonb_array_elements_text(d.restore_order) loop
    if to_regclass('public.' || quote_ident(v_tbl)) is null then
      raise exception 'Can''t restore: the table % no longer exists.', v_tbl using errcode = 'P0001';
    end if;
    select array_agg(a.attname::text) into v_cols
    from pg_attribute a
    where a.attrelid = ('public.' || quote_ident(v_tbl))::regclass and a.attnum > 0 and not a.attisdropped;

    for v_row in select jsonb_array_elements(coalesce(d.snapshot -> v_tbl, '[]'::jsonb)) loop
      v_label := v_tbl || ' row ' || coalesce(v_row ->> 'id', '?');
      if v_tbl = 'packing_weights' and v_row ->> 'serial' is not null then
        v_label := v_label || ' (box ' || (v_row ->> 'serial') || ')';
      end if;

      -- The table changed in a way the copy doesn't fit.
      select array_agg(k) into v_extra from jsonb_object_keys(v_row) k where k <> all (v_cols);
      if v_extra is not null then
        raise exception 'Can''t restore %: the table no longer has column(s) %.', v_label, array_to_string(v_extra, ', ')
          using errcode = 'P0001';
      end if;
      select array_agg(a.attname::text) into v_missing
      from pg_attribute a
      where a.attrelid = ('public.' || quote_ident(v_tbl))::regclass and a.attnum > 0 and not a.attisdropped
        and a.attnotnull and not a.atthasdef and a.attidentity = '' and a.attgenerated = ''
        and not (v_row ? a.attname::text);
      if v_missing is not null then
        raise exception 'Can''t restore %: the table now needs column(s) % that the copy doesn''t have.', v_label,
          array_to_string(v_missing, ', ') using errcode = 'P0001';
      end if;

      -- Already back, or the same box recorded again since.
      if v_row ? 'id' then
        execute format('select exists (select 1 from public.%I where id = ($1 ->> ''id'')::uuid)', v_tbl)
          into v_ref using v_row;
        if v_ref::boolean then
          raise exception 'Can''t restore %: a row with that id is already there.', v_label using errcode = 'P0001';
        end if;
      end if;
      if v_tbl = 'packing_weights' then
        if v_row ->> 'serial' is not null and v_row ->> 'gtin' is not null then
          select coalesce(c.name, 'Not assigned') || ', week of ' || to_char(coalesce(o.week_id, pw.week_id), 'FMMon FMDD')
            into v_what
          from public.packing_weights pw
          left join public.orders o on o.id = pw.order_id
          left join public.customers c on c.id = o.customer_id
          where pw.gtin = v_row ->> 'gtin' and pw.serial = v_row ->> 'serial'
          limit 1;
          if v_what is not null then
            raise exception 'Can''t restore %: serial % has been scanned again since (%). Delete that scan first if this one is right.',
              v_label, v_row ->> 'serial', v_what using errcode = 'P0001';
          end if;
          if exists (select 1 from public.freezer_boxes b
                     where b.gtin = v_row ->> 'gtin' and b.serial = v_row ->> 'serial' and b.qty_left > 0) then
            raise exception 'Can''t restore %: serial % is in the freezer now.', v_label, v_row ->> 'serial'
              using errcode = 'P0001';
          end if;
        end if;
        if v_row ->> 'client_id' is not null and exists (
             select 1 from public.packing_weights pw where pw.client_id = (v_row ->> 'client_id')::uuid) then
          raise exception 'Can''t restore %: its scan (client_id %) has been saved again since.', v_label, v_row ->> 'client_id'
            using errcode = 'P0001';
        end if;
        if v_row ->> 'order_id' is not null and not exists (
             select 1 from public.orders o where o.id = (v_row ->> 'order_id')::uuid) then
          raise exception 'Can''t restore %: its order (% for the week of %) no longer exists.', v_label,
            coalesce(d.context ->> 'customer', v_row ->> 'order_id'), coalesce(d.context ->> 'week_id', '?') using errcode = 'P0001';
        end if;
        if v_row ->> 'week_id' is not null and not exists (
             select 1 from public.weeks wk where wk.id = (v_row ->> 'week_id')::date) then
          raise exception 'Can''t restore %: the week of % no longer exists.', v_label, v_row ->> 'week_id' using errcode = 'P0001';
        end if;
        if v_row ->> 'pallet_id' is not null and not exists (
             select 1 from public.pallets p where p.id = (v_row ->> 'pallet_id')::uuid) then
          raise exception 'Can''t restore %: its pallet % no longer exists.', v_label,
            coalesce(nullif(d.context ->> 'pallet_tag', ''), v_row ->> 'pallet_id') using errcode = 'P0001';
        end if;
        select o.week_id into v_week from public.orders o where o.id = (v_row ->> 'order_id')::uuid;
        v_week := coalesce(v_week, (v_row ->> 'week_id')::date);
        if v_week is not null and public.week_is_closed(v_week) then
          raise exception 'Can''t restore %: the week of % is closed on the Weekly P&L. Reopen it there first.', v_label,
            to_char(v_week, 'FMMon FMDD, YYYY') using errcode = 'P0001';
        end if;
        if exists (select 1 from public.invoices i join public.orders o on o.customer_id = i.customer_id and o.week_id = i.week_id
                   where o.id = (v_row ->> 'order_id')::uuid and i.sale_no is null and i.status in ('finalized', 'sent')) then
          raise exception 'Can''t restore %: the store''s invoice is finalized. Reopen the invoice first.', v_label
            using errcode = 'P0001';
        end if;
      end if;

      -- Every link the row has must still lead somewhere (or to a row put back before it).
      for v_fk in
        select a.attname::text as col, ft.relname::text as ftable, fa.attname::text as fcol
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        join pg_class ft on ft.oid = c.confrelid
        join pg_attribute fa on fa.attrelid = c.confrelid and fa.attnum = c.confkey[1]
        where c.conrelid = ('public.' || quote_ident(v_tbl))::regclass and c.contype = 'f' and array_length(c.conkey, 1) = 1
      loop
        continue when v_row ->> v_fk.col is null;
        execute format('select exists (select 1 from public.%I where %I::text = $1)', v_fk.ftable, v_fk.fcol)
          into v_ref using v_row ->> v_fk.col;
        if not v_ref::boolean and not exists (
             select 1 from jsonb_array_elements(coalesce(d.snapshot -> v_fk.ftable, '[]'::jsonb)) x
             where x ->> v_fk.fcol = v_row ->> v_fk.col) then
          raise exception 'Can''t restore %: its % (%) no longer exists in %.', v_label, v_fk.col, v_row ->> v_fk.col, v_fk.ftable
            using errcode = 'P0001';
        end if;
      end loop;
    end loop;
  end loop;

  -- Put every row back, exactly as it was.
  perform set_config('uvl.restoring', 'on', true);
  perform set_config('uvl.source', 'restored (Deleted boxes)', true);
  for v_tbl in select jsonb_array_elements_text(d.restore_order) loop
    for v_row in select jsonb_array_elements(coalesce(d.snapshot -> v_tbl, '[]'::jsonb)) loop
      select string_agg(quote_ident(k), ', ') into v_collist from jsonb_object_keys(v_row) k;
      execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)',
                     v_tbl, v_collist, v_collist, v_tbl) using v_row;
      -- Check it landed as it was.
      execute format('select to_jsonb(t) from public.%I t where t.id = ($1 ->> ''id'')::uuid', v_tbl) into v_now using v_row;
      if v_row ? 'id' and (v_now is null or (select jsonb_object_agg(k, v_now -> k) from jsonb_object_keys(v_row) k) <> v_row) then
        raise exception 'Can''t restore %: it didn''t come back exactly as it was. Nothing was restored.',
          v_tbl || ' row ' || (v_row ->> 'id') using errcode = 'P0001';
      end if;
      v_n := v_n + 1;
    end loop;
  end loop;
  perform set_config('uvl.restoring', '', true);

  select coalesce(nullif(btrim(pr.display_name), ''), 'Someone') into v_name from public.profiles pr where pr.id = auth.uid();
  update public.deleted_records
  set restored_at = now(), restored_by = auth.uid(), restored_by_name = coalesce(v_name, 'Back end')
  where id = d.id;
  perform set_config('uvl.source', '', true);

  return jsonb_build_object('restored', v_n, 'summary', d.summary, 'entity_key', d.entity_key);
end;
$$;

revoke execute on function public.restore_deleted_record(uuid) from public, anon;
grant execute on function public.restore_deleted_record(uuid) to authenticated, service_role;

-- "Restored · name, time" on Packing (packers can't read deleted_records). ---

create or replace function public.restored_boxes(p_week date)
returns table (box_id uuid, restored_at timestamptz, restored_by_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select (d.context ->> 'box_id')::uuid, d.restored_at, coalesce(nullif(d.restored_by_name, ''), 'Someone')
  from public.deleted_records d
  where d.entity_type = 'box' and d.restored_at is not null and (d.context ->> 'week_id')::date = p_week
    and public.can_view('packing');
$$;

revoke execute on function public.restored_boxes(date) from public, anon;
grant execute on function public.restored_boxes(date) to authenticated, service_role;
