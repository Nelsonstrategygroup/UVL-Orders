-- P&L Trends, stage 1: who can see it, its settings, the weekly summaries it
-- and Ask read, notes, and each person's last choices (Lucas, 12/10/26; plan in
-- docs/pnl-trends-plan.md).
--
-- * can_view_pl_trends(): the one check. Every new table, view and function,
--   the page, the API and Ask call it. While "Who can see P&L Trends" is
--   Admins (the default): active admins. When it's Owners only: active
--   owners (linked on the Owners list, pnl_owners), whatever their role.
-- * The owner flag is the existing Owners list (Lucas's answer: reuse it).
--   From now on only an owner can add, link, unlink or remove an owner
--   (was any admin), and the last owner with a login can't be removed.
--   Lucas is added and linked. Kathy stays an owner. Eric's name stays unlinked.
--   set_owner() is the Users screen's "Owner" checkbox.
-- * pl_trends_settings: one row. access (owner changes only), the outlier
--   window and band (anyone who can see Trends). Written only by
--   set_pl_trends_setting(); every change is in the audit log.
-- * pnl_week_summaries: each week's P&L figures, saved by the server (service
--   role) from the same code as the Weekly P&L, for Trends and Ask. Read with
--   can_view_pl_trends(). Nobody signed in writes it.
-- * pl_notes: notes pinned to a week. Deleted only through delete_pl_note(),
--   which saves the deleted_records snapshot first; restore_pl_note() puts it
--   back. deleted_records takes entity_type 'pl_note', and admins without
--   Trends can't read note snapshots.
-- * pl_trends_prefs: each person's last choices on the page (their own row).
-- * Ask: a new reader ai_reader_owner (admin's views + Trends; Lucas sets its
--   password and AI_DB_URL_OWNER), and the views ai.pnl_week_trends and
--   ai.pnl_trend_notes. ai_reader_admin is granted them only while the setting
--   is Admins: set_pl_trends_setting() re-grants in the same transaction, so
--   switching needs no redeploy. Each view also checks the setting itself,
--   and returns nothing under a preview (uvl.trends_preview = on).
--
-- Foreign keys: pl_notes.week_id -> weeks (the first between them). No other.
-- Undo: supabase/rollback/20261212000100_revert.sql

-- ---------------------------------------------------------------------------
-- Owners: active, and only owners change the list
-- ---------------------------------------------------------------------------

-- Is the signed-in person an owner (and active)?
create or replace function public.is_pnl_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.pnl_owners o
    join public.profiles p on p.id = o.profile_id
    where o.profile_id = auth.uid() and p.active);
$$;

drop policy "pnl_owners: admin" on public.pnl_owners;
create policy "pnl_owners: admin read" on public.pnl_owners for select to authenticated
  using ((select public.is_admin()));
create policy "pnl_owners: owner change" on public.pnl_owners for all to authenticated
  using ((select public.is_pnl_owner())) with check ((select public.is_pnl_owner()));

-- Never leave the list without an owner who can sign in (someone must be able
-- to change it). The back end (nobody signed in) may.
create or replace function public.pnl_owners_keep_one()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null and not exists (
       select 1 from public.pnl_owners o join public.profiles p on p.id = o.profile_id where p.active) then
    raise exception 'There must always be at least one owner with a login.' using errcode = 'P0001';
  end if;
  return null;
end;
$$;
revoke execute on function public.pnl_owners_keep_one() from public, anon, authenticated;
create constraint trigger pnl_owners_keep_one after update or delete on public.pnl_owners
  deferrable initially deferred
  for each row execute function public.pnl_owners_keep_one();

-- The Users screen's Owner checkbox. On: links the person's name on the list
-- if it's there without a login, otherwise adds them. Off: removes them from
-- the list (their past reviews stay).
create or replace function public.set_owner(p_user uuid, p_owner boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_id uuid;
begin
  if auth.uid() is not null and not public.is_pnl_owner() then
    raise exception 'Only an owner can change who is an owner.' using errcode = '42501';
  end if;
  select display_name into v_name from public.profiles where id = p_user;
  if v_name is null then
    raise exception 'There is no user %.', p_user using errcode = 'P0002';
  end if;
  perform set_config('uvl.source', 'Users (Owner)', true);
  if p_owner then
    if exists (select 1 from public.pnl_owners where profile_id = p_user) then
      return;
    end if;
    select id into v_id from public.pnl_owners
    where profile_id is null and lower(btrim(name)) = lower(btrim(v_name))
    order by sort limit 1;
    if v_id is not null then
      update public.pnl_owners set profile_id = p_user where id = v_id;
    else
      insert into public.pnl_owners (name, profile_id, sort)
      values (v_name, p_user, coalesce((select max(sort) from public.pnl_owners), 0) + 1);
    end if;
  else
    delete from public.pnl_owners where profile_id = p_user;
  end if;
  perform set_config('uvl.source', '', true);
end;
$$;
revoke execute on function public.set_owner(uuid, boolean) from public, anon;
grant execute on function public.set_owner(uuid, boolean) to authenticated, service_role;

-- Lucas is an owner (for testing Trends), by name, linked to his login.
insert into public.pnl_owners (name, profile_id, sort)
select 'Lucas Nelson', p.id, coalesce((select max(sort) from public.pnl_owners), 0) + 1
from public.profiles p
where p.display_name = 'Lucas Nelson'
  and not exists (select 1 from public.pnl_owners o where o.profile_id = p.id)
limit 1;

-- ---------------------------------------------------------------------------
-- Settings and the one check
-- ---------------------------------------------------------------------------
create table public.pl_trends_settings (
  id boolean primary key default true check (id),
  -- Who can see P&L Trends: 'admins' (default) or 'owners'.
  access text not null default 'admins' check (access in ('admins', 'owners')),
  -- Normal range: average of the prior N periods, plus or minus this many standard deviations.
  outlier_window int not null default 8 check (outlier_window between 2 and 52),
  outlier_band numeric(4, 2) not null default 1.5 check (outlier_band > 0 and outlier_band <= 5),
  updated_by uuid,
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
comment on table public.pl_trends_settings is
  'P&L Trends settings (one row): who can see Trends, and the outlier window and band. Written only by set_pl_trends_setting().';
insert into public.pl_trends_settings (id) values (true);

create trigger pl_trends_settings_updated_at before update on public.pl_trends_settings
  for each row execute function public.set_updated_at();
create trigger pl_trends_settings_audit after insert or update or delete on public.pl_trends_settings
  for each row execute function public.audit_row();
alter table public.pl_trends_settings enable row level security;
-- Admins can read who it's open to (no figures in it); nobody writes directly.
create policy "pl_trends_settings: admin read" on public.pl_trends_settings for select to authenticated
  using ((select public.is_admin()) or (select public.is_pnl_owner()));
revoke all on public.pl_trends_settings from anon;
revoke insert, update, delete, truncate on public.pl_trends_settings from authenticated;
grant select on public.pl_trends_settings to authenticated;
grant all on public.pl_trends_settings to service_role;
alter publication supabase_realtime add table public.pl_trends_settings;

-- THE check. Nothing else decides who sees P&L Trends.
create or replace function public.can_view_pl_trends()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case s.access when 'owners' then public.is_pnl_owner() else public.is_admin() end
    from public.pl_trends_settings s where s.id), false);
$$;
revoke execute on function public.can_view_pl_trends() from public, anon;
grant execute on function public.can_view_pl_trends() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Ask: the owner reader, and grants that follow the setting
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ai_reader_owner') then
    create role ai_reader_owner login noinherit nocreatedb nocreaterole connection limit 10;
  end if;
  alter role ai_reader_owner set default_transaction_read_only = on;
  alter role ai_reader_owner set statement_timeout = '5s';
  alter role ai_reader_owner set idle_in_transaction_session_timeout = '15s';
  alter role ai_reader_owner set search_path = ai;
  grant usage on schema ai to ai_reader_owner;
end $$;

-- As in 20261126000100, plus: the owner reader reads every view, like admin;
-- a view whose areas are {trends} goes to the owner reader always and to the
-- admin reader only while P&L Trends is open to admins; never to other roles.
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
  v_admins boolean := coalesce((select access = 'admins' from public.pl_trends_settings where id), true);
begin
  for r in select * from (values ('admin', 'ai_reader_admin'), ('office', 'ai_reader_office'),
                                 ('packing', 'ai_reader_packing'), ('viewer', 'ai_reader_viewer'),
                                 ('billing', 'ai_reader_billing'), ('owner', 'ai_reader_owner')) x(app_role, reader) loop
    if not exists (select 1 from pg_roles where rolname = r.reader) then
      continue;
    end if;
    for v in select va.view_name, va.areas from ai_private.view_areas va
             join pg_views pv on pv.schemaname = 'ai' and pv.viewname = va.view_name loop
      if 'trends' = any (v.areas) then
        allowed := r.app_role = 'owner' or (r.app_role = 'admin' and v_admins);
      else
        allowed := r.app_role in ('admin', 'owner')
          or '*' = any (v.areas)
          or exists (select 1 from public.role_permissions p
                     where p.role = r.app_role and p.area = any (v.areas) and p.level >= 1);
      end if;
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

-- Change a setting. p_access: owners only. Window and band: anyone who can
-- see Trends. Null leaves a value as it is.
create or replace function public.set_pl_trends_setting(p_access text default null, p_window int default null, p_band numeric default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.pl_trends_settings;
begin
  select * into s from public.pl_trends_settings where id for update;
  if p_access is not null and p_access is distinct from s.access then
    if auth.uid() is not null and not public.is_pnl_owner() then
      raise exception 'Only an owner can change who sees P&L Trends.' using errcode = '42501';
    end if;
  end if;
  if (p_window is not null and p_window is distinct from s.outlier_window)
     or (p_band is not null and p_band is distinct from s.outlier_band) then
    if auth.uid() is not null and not public.can_view_pl_trends() then
      raise exception 'Not available for your account.' using errcode = '42501';
    end if;
  end if;
  perform set_config('uvl.source', 'P&L Setup (Trends)', true);
  update public.pl_trends_settings set
    access = coalesce(p_access, access),
    outlier_window = coalesce(p_window, outlier_window),
    outlier_band = coalesce(p_band, outlier_band),
    updated_by = auth.uid(),
    updated_by_name = coalesce((select display_name from public.profiles where id = auth.uid()), 'Back end')
  where id;
  perform set_config('uvl.source', '', true);
  if p_access is not null and p_access is distinct from s.access then
    perform ai_private.sync_reader_grants();
  end if;
end;
$$;
revoke execute on function public.set_pl_trends_setting(text, int, numeric) from public, anon;
grant execute on function public.set_pl_trends_setting(text, int, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Weekly summaries (saved by the server from the Weekly P&L's own code)
-- ---------------------------------------------------------------------------
create table public.pnl_week_summaries (
  week_id date primary key,
  invoice_number text,
  -- open | reviewed | closed, as the Weekly P&L shows it.
  status text not null check (status in ('open', 'reviewed', 'closed')),
  -- Open, or any completeness check failing.
  draft boolean not null,
  checks text[] not null default '{}',
  -- Lambs on the week's carcass weights; carcass lb from them.
  lambs int not null default 0,
  carcass_lb numeric(12, 2) not null default 0,
  no_processing boolean not null default false,
  -- Dollars. Null where the Weekly P&L can't work it out yet.
  income numeric(14, 2),
  expense numeric(14, 2),
  net numeric(14, 2),
  sales numeric(14, 2),
  other_income numeric(14, 2),
  freight_income numeric(14, 2),
  one_off_income numeric(14, 2),
  freezer_in numeric(14, 2),
  freezer_out numeric(14, 2),
  net_freezer numeric(14, 2),
  -- Every line of the week: [{key, name, side ('income'|'expense'), group, bar, amount, adj}].
  lines jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array'),
  -- Sales by customer and product group: [{customer_id, customer, chain_id, chain, group, product_id, product, lb, amount}].
  sales_detail jsonb not null default '[]'::jsonb check (jsonb_typeof(sales_detail) = 'array'),
  -- 'closed snapshot' or 'live'.
  source text not null check (source in ('closed snapshot', 'live')),
  computed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
comment on table public.pnl_week_summaries is
  'Each week''s P&L figures, saved by the server from the Weekly P&L''s own code (lib/pnl), for P&L Trends and Ask. A copy, never the source: the Weekly P&L is.';

create trigger pnl_week_summaries_updated_at before update on public.pnl_week_summaries
  for each row execute function public.set_updated_at();
alter table public.pnl_week_summaries enable row level security;
create policy "pnl_week_summaries: trends read" on public.pnl_week_summaries for select to authenticated
  using ((select public.can_view_pl_trends()));
-- No write policy: only the server (service role) saves it.
revoke all on public.pnl_week_summaries from anon;
revoke insert, update, delete, truncate on public.pnl_week_summaries from authenticated;
grant select on public.pnl_week_summaries to authenticated;
grant all on public.pnl_week_summaries to service_role;

-- ---------------------------------------------------------------------------
-- Notes on the timeline
-- ---------------------------------------------------------------------------
create table public.pl_notes (
  id uuid primary key default gen_random_uuid(),
  week_id date not null references public.weeks (id),
  body text not null check (btrim(body) <> ''),
  category text not null check (category in ('Price change', 'Kill volume', 'Freezer', 'Customer', 'Cost change', 'Correction', 'Other')),
  -- Optional links, kept as plain ids (no foreign keys).
  adjustment_id uuid,
  audit_id bigint,
  created_by uuid not null default auth.uid(),
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
comment on table public.pl_notes is
  'Notes pinned to a week on P&L Trends. Edited by their author; deleted only by delete_pl_note() (snapshot in deleted_records).';
create index pl_notes_week on public.pl_notes (week_id);

create or replace function public.pl_notes_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if current_setting('uvl.restoring', true) = 'on' then
      return new;
    end if;
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_by_name := coalesce((select display_name from public.profiles where id = auth.uid()), nullif(new.created_by_name, ''), 'Back end');
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_by_name := old.created_by_name;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;
revoke execute on function public.pl_notes_stamp() from public, anon, authenticated;
create trigger pl_notes_stamp before insert or update on public.pl_notes
  for each row execute function public.pl_notes_stamp();
create trigger pl_notes_updated_at before update on public.pl_notes
  for each row execute function public.set_updated_at();
create trigger pl_notes_audit after insert or update or delete on public.pl_notes
  for each row execute function public.audit_row();

alter table public.pl_notes enable row level security;
create policy "pl_notes: trends read" on public.pl_notes for select to authenticated
  using ((select public.can_view_pl_trends()));
create policy "pl_notes: trends add" on public.pl_notes for insert to authenticated
  with check ((select public.can_view_pl_trends()) and created_by = auth.uid());
create policy "pl_notes: author edits" on public.pl_notes for update to authenticated
  using ((select public.can_view_pl_trends()) and created_by = auth.uid())
  with check ((select public.can_view_pl_trends()) and created_by = auth.uid());
-- No delete policy: delete_pl_note() keeps a copy first.
revoke all on public.pl_notes from anon;
revoke delete, truncate on public.pl_notes from authenticated;
grant select, insert, update on public.pl_notes to authenticated;
grant all on public.pl_notes to service_role;
alter publication supabase_realtime add table public.pl_notes;

-- Deleted notes go to deleted_records too; their text stays behind Trends.
alter table public.deleted_records drop constraint deleted_records_entity_type_check;
alter table public.deleted_records add constraint deleted_records_entity_type_check
  check (entity_type in ('box', 'pl_note'));
drop policy deleted_records_admin_read on public.deleted_records;
create policy deleted_records_admin_read on public.deleted_records
  for select to authenticated using (public.is_admin() and (entity_type <> 'pl_note' or public.can_view_pl_trends()));

-- Delete a note: its author or an owner (while they can see Trends); the back end.
create or replace function public.delete_pl_note(p_id uuid, p_reason text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  n public.pl_notes;
  v_name text;
  v_id uuid;
begin
  select * into n from public.pl_notes where id = p_id for update;
  if n.id is null then
    return null;
  end if;
  if auth.uid() is not null and not (public.can_view_pl_trends() and (n.created_by = auth.uid() or public.is_pnl_owner())) then
    raise exception 'Only the person who wrote this note, or an owner, can delete it.' using errcode = '42501';
  end if;
  select coalesce(nullif(btrim(display_name), ''), 'Someone') into v_name from public.profiles where id = auth.uid();
  insert into public.deleted_records (deleted_by, deleted_by_name, reason, entity_type, entity_key, summary,
                                      snapshot, restore_order, schema_version, context)
  values (auth.uid(), coalesce(v_name, 'Back end'), nullif(btrim(coalesce(p_reason, '')), ''), 'pl_note', n.id::text,
          concat_ws(' · ', 'Note', n.category, 'Week of ' || to_char(n.week_id, 'FMMon FMDD'), left(n.body, 80)),
          jsonb_build_object('pl_notes', jsonb_build_array(to_jsonb(n))), '["pl_notes"]'::jsonb, public.schema_version(),
          jsonb_build_object('week_id', n.week_id, 'category', n.category, 'author', n.created_by_name))
  returning id into v_id;
  perform set_config('uvl.source', 'deleted (P&L Trends note)', true);
  delete from public.pl_notes where id = n.id;
  perform set_config('uvl.source', '', true);
  return v_id;
end;
$$;
revoke execute on function public.delete_pl_note(uuid, text) from public, anon;
grant execute on function public.delete_pl_note(uuid, text) to authenticated, service_role;

-- Put a deleted note back, exactly as it was: owners (while they can see
-- Trends), the person who deleted it within 5 minutes (Undo), the back end.
create or replace function public.restore_pl_note(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
  d public.deleted_records;
  v_row jsonb;
  v_note public.pl_notes;
begin
  select * into d from public.deleted_records where id = p_id and entity_type = 'pl_note' for update;
  if d.id is null then
    raise exception 'There is no deleted note %.', p_id using errcode = 'P0002';
  end if;
  if auth.uid() is not null and not (public.can_view_pl_trends() and (
       public.is_pnl_owner() or (d.deleted_by = auth.uid() and d.deleted_at > now() - interval '5 minutes'))) then
    raise exception 'Only an owner can restore this note.' using errcode = '42501';
  end if;
  if d.restored_at is not null then
    raise exception 'This note was already put back by % on %.', coalesce(nullif(d.restored_by_name, ''), 'someone'),
      to_char(d.restored_at at time zone 'America/Los_Angeles', 'FMMon FMDD at FMHH12:MI AM') using errcode = 'P0001';
  end if;
  v_row := d.snapshot -> 'pl_notes' -> 0;
  v_note := jsonb_populate_record(null::public.pl_notes, v_row);
  if exists (select 1 from public.pl_notes where id = v_note.id) then
    raise exception 'Can''t restore: pl_notes row % is already there.', v_note.id using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.weeks where id = v_note.week_id) then
    raise exception 'Can''t restore: the week % no longer exists.', v_note.week_id using errcode = 'P0001';
  end if;
  perform set_config('uvl.restoring', 'on', true);
  perform set_config('uvl.source', 'restored (P&L Trends note)', true);
  insert into public.pl_notes select v_note.*;
  perform set_config('uvl.restoring', '', true);
  perform set_config('uvl.source', '', true);
  update public.deleted_records set restored_at = now(), restored_by = auth.uid(),
    restored_by_name = coalesce((select display_name from public.profiles where id = auth.uid()), 'Back end')
  where id = d.id;
  return v_note.id;
end;
$$;
revoke execute on function public.restore_pl_note(uuid) from public, anon;
grant execute on function public.restore_pl_note(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Each person's last choices on the Trends page
-- ---------------------------------------------------------------------------
create table public.pl_trends_prefs (
  user_id uuid primary key default auth.uid(),
  prefs jsonb not null default '{}'::jsonb check (jsonb_typeof(prefs) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
comment on table public.pl_trends_prefs is 'P&L Trends: each person''s last choices (period, measure, range, toggles).';
create trigger pl_trends_prefs_updated_at before update on public.pl_trends_prefs
  for each row execute function public.set_updated_at();
alter table public.pl_trends_prefs enable row level security;
create policy "pl_trends_prefs: own" on public.pl_trends_prefs for all to authenticated
  using (user_id = auth.uid() and (select public.can_view_pl_trends()))
  with check (user_id = auth.uid() and (select public.can_view_pl_trends()));
revoke all on public.pl_trends_prefs from anon;
grant select, insert, update, delete on public.pl_trends_prefs to authenticated;
grant all on public.pl_trends_prefs to service_role;

-- ---------------------------------------------------------------------------
-- Ask views. Each also checks the setting itself (second lock), and returns
-- nothing when the app previews "as a non-owner admin".
-- ---------------------------------------------------------------------------
create view ai.pnl_week_trends as
  select s.week_id, s.invoice_number, s.status, s.draft, s.checks, s.lambs, s.carcass_lb, s.no_processing,
         s.income, s.expense, s.net, s.sales, s.other_income, s.freight_income, s.one_off_income,
         s.freezer_in, s.freezer_out, s.net_freezer, s.lines, s.sales_detail, s.source, s.computed_at
  from public.pnl_week_summaries s
  where coalesce(current_setting('uvl.trends_preview', true), '') <> 'on'
    and (current_user = 'ai_reader_owner'
         or (current_user = 'ai_reader_admin' and exists (select 1 from public.pl_trends_settings t where t.id and t.access = 'admins')));
create view ai.pnl_trend_notes as
  select n.id, n.week_id, n.category, n.body, n.created_by_name, n.created_at, n.updated_at
  from public.pl_notes n
  where coalesce(current_setting('uvl.trends_preview', true), '') <> 'on'
    and (current_user = 'ai_reader_owner'
         or (current_user = 'ai_reader_admin' and exists (select 1 from public.pl_trends_settings t where t.id and t.access = 'admins')));
revoke all on ai.pnl_week_trends, ai.pnl_trend_notes from public, anon, authenticated, service_role;

insert into ai_private.view_areas (view_name, areas) values
  ('pnl_week_trends', '{trends}'), ('pnl_trend_notes', '{trends}');

select ai_private.sync_reader_grants();
