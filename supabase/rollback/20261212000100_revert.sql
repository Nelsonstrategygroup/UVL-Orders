-- Undo 20261212000100_pl_trends.sql: removes P&L Trends' settings, summaries,
-- notes, prefs, the Ask views and the owner reader; any admin can change the
-- Owners list again. Lucas stays on the Owners list (remove him in P&L Setup
-- if wanted). Deleted note copies stay in deleted_records, so the entity_type
-- check keeps 'pl_note' if any exist. Audit log rows stay.
-- Run with: npx supabase db query --linked -f supabase/rollback/20261212000100_revert.sql

begin;
delete from ai_private.view_areas where view_name in ('pnl_week_trends', 'pnl_trend_notes');
drop view if exists ai.pnl_week_trends;
drop view if exists ai.pnl_trend_notes;

-- Grants as in 20261126000100 (no owner reader, no trends views).
create or replace function ai_private.sync_reader_grants()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v record;
  allowed boolean;
begin
  for r in select * from (values ('admin', 'ai_reader_admin'), ('office', 'ai_reader_office'),
                                 ('packing', 'ai_reader_packing'), ('viewer', 'ai_reader_viewer'),
                                 ('billing', 'ai_reader_billing')) x(app_role, reader) loop
    for v in select va.view_name, va.areas from ai_private.view_areas va
             join pg_views pv on pv.schemaname = 'ai' and pv.viewname = va.view_name loop
      allowed := r.app_role = 'admin'
        or '*' = any (v.areas)
        or exists (select 1 from public.role_permissions p
                   where p.role = r.app_role and p.area = any (v.areas) and p.level >= 1);
      if allowed then
        execute format('grant select on ai.%I to %I', v.view_name, r.reader);
      else
        execute format('revoke all on ai.%I from %I', v.view_name, r.reader);
      end if;
    end loop;
  end loop;
end;
$$;
revoke execute on function ai_private.sync_reader_grants() from public, anon, authenticated;
revoke all on all tables in schema ai from ai_reader_owner;
revoke usage on schema ai from ai_reader_owner;
drop role if exists ai_reader_owner;

drop function if exists public.restore_pl_note(uuid);
drop function if exists public.delete_pl_note(uuid, text);
drop policy deleted_records_admin_read on public.deleted_records;
create policy deleted_records_admin_read on public.deleted_records
  for select to authenticated using (public.is_admin());
do $$
begin
  if not exists (select 1 from public.deleted_records where entity_type = 'pl_note') then
    alter table public.deleted_records drop constraint deleted_records_entity_type_check;
    alter table public.deleted_records add constraint deleted_records_entity_type_check check (entity_type in ('box'));
  end if;
end $$;

alter publication supabase_realtime drop table public.pl_notes;
drop table if exists public.pl_notes;
drop function if exists public.pl_notes_stamp();
drop table if exists public.pl_trends_prefs;
drop table if exists public.pnl_week_summaries;
drop function if exists public.set_pl_trends_setting(text, int, numeric);
drop function if exists public.can_view_pl_trends();
alter publication supabase_realtime drop table public.pl_trends_settings;
drop table if exists public.pl_trends_settings;

drop function if exists public.set_owner(uuid, boolean);
drop trigger if exists pnl_owners_keep_one on public.pnl_owners;
drop function if exists public.pnl_owners_keep_one();
drop policy if exists "pnl_owners: owner change" on public.pnl_owners;
drop policy if exists "pnl_owners: admin read" on public.pnl_owners;
create policy "pnl_owners: admin" on public.pnl_owners for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
-- is_pnl_owner() as in 20261121000100 (no active check).
create or replace function public.is_pnl_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.pnl_owners where profile_id = auth.uid());
$$;

delete from supabase_migrations.schema_migrations where version = '20261212000100';
commit;
