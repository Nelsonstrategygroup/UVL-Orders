-- Undoes the rules in 20261209000100_freezer_inventory_rules.sql: take-outs
-- count only when packed for an order (or a half or whole order) from a box
-- that counted going in; Put away doesn't count unless an admin ticks it.
-- The data changes (the four Raven boxes, the eight 12/7 boxes, the shanks
-- take-out, take-outs now counting) stay: undo them by hand from the audit log
-- (source 'freezer income fixes, Lucas 12/8/26 (migration)') if needed.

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
  if tg_op = 'INSERT' then
    select * into b from public.freezer_boxes where id = new.box_id for update;
    if new.qty > b.qty_left then
      raise exception 'Only % left in that box.', trim(to_char(b.qty_left, 'FM999990.##')) using errcode = '23514';
    end if;
    if new.week_id is null then
      new.week_id := public.order_week(new.taken_on);
    end if;
    if new.reason in ('packed', 'half_whole') then
      new.counts_in_pnl := b.counts_as_income;
    elsif new.counts_in_pnl and not (public.is_admin() and b.counts_as_income) then
      new.counts_in_pnl := false;
    end if;
  end if;
  return new;
end $$;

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
    elsif new.counts_as_income and not public.is_admin() then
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
    if new.qty is distinct from old.qty then
      new.qty_left := new.qty - coalesce((select sum(t.qty) from public.freezer_takes t where t.box_id = new.id), 0);
      if new.qty_left < 0 then
        raise exception 'More has been taken out of this box than that.';
      end if;
    end if;
  end if;
  return new;
end $$;

create or replace function public.set_freezer_income(p_id uuid, p_counts boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change whether this counts as freezer income.' using errcode = '42501';
  end if;
  update public.freezer_boxes set counts_as_income = p_counts where id = p_id;
  update public.freezer_takes set counts_in_pnl = p_counts where box_id = p_id and reason in ('packed', 'half_whole');
end $$;

alter table public.pnl_adjustments
  drop constraint pnl_adjustments_side,
  add constraint pnl_adjustments_side check (
    line_key is null
    or side = case when line_key in ('income', 'freezer_in', 'freezer_out') then 'income' else 'expense' end);
