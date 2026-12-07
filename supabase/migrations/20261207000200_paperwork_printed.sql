-- When the week's shipping paperwork was last printed (Lucas, 12/7/26).
--
-- Delete scan warns "Shipping documents for this week were already printed.
-- Reprint them." The app didn't record printing the pallet paperwork
-- (manifests, pallet labels, cross dock sheets), only box labels. Opening the
-- print window on any of them now stamps the week.
--
-- No foreign key for who (weeks already links to profiles once:
-- labels_printed_by; a second link would break API embeds, 20261026000300).
--
-- Undo: supabase/rollback/20261207000200_revert.sql

alter table public.weeks
  add column paperwork_printed_at timestamptz,
  add column paperwork_printed_by_name text;

comment on column public.weeks.paperwork_printed_at is
  'When a manifest, pallet labels or cross dock sheet of the week was last sent to print (mark_paperwork_printed).';

create or replace function public.mark_paperwork_printed(p_week date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_name text;
begin
  if not public.can_view('packing') then
    raise exception 'You don''t have permission to print the pallet paperwork.' using errcode = '42501';
  end if;
  select coalesce(nullif(btrim(display_name), ''), 'Someone') into v_name from public.profiles where id = auth.uid();
  perform set_config('uvl.source', 'printed pallet paperwork', true);
  update public.weeks set paperwork_printed_at = now(), paperwork_printed_by_name = coalesce(v_name, 'Someone')
  where id = p_week;
end;
$$;

revoke execute on function public.mark_paperwork_printed(date) from public, anon;
grant execute on function public.mark_paperwork_printed(date) to authenticated, service_role;
