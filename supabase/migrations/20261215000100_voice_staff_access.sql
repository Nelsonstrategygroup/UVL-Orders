-- Voice tools for the staff agent (ElevenLabs "UVL Staff"): staff phone PINs,
-- PIN tries and lockouts, voice sessions and a log of every tool call.
-- 12/5/26 "Voice Agent Calculations and Ask Access" section 3, as changed by
-- the 12/13/26 "Staff Phone PINs" prompt: verify_pin returns only a first
-- name, a phone call is trusted by its verified ElevenLabs conversation ID
-- (never a token), and lockout is by caller number and by call.
--
-- Secret things live in schema voice_private, which the API never exposes:
-- PIN hashes (hashed and salted by the server, scrypt; the PIN itself never
-- reaches the database) and sessions (only a hash of an app session token).
-- The server reaches them through the functions below, which only the
-- service role may run. Nothing here returns a PIN hash to a signed-in person.
--
-- Undo: supabase/rollback/20261215000100_revert.sql

create schema if not exists voice_private;
revoke all on schema voice_private from public, anon, authenticated;
grant usage on schema voice_private to service_role;

-- One PIN per staff person, and their mobile number (optional: when one is on
-- file, the caller's number must match it).
create table voice_private.staff_pins (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  pin_hash text,
  pin_set_at timestamptz,
  pin_set_by uuid,
  mobile text check (mobile is null or mobile ~ '^[0-9]{10}$'),
  updated_at timestamptz not null default now()
);
alter table voice_private.staff_pins enable row level security;
revoke all on voice_private.staff_pins from public, anon, authenticated;
grant all on voice_private.staff_pins to service_role;

-- Who a voice conversation is: a phone call verified by PIN (by its
-- conversation ID), or an app session (by a hash of its token).
create table voice_private.sessions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  channel text not null check (channel in ('phone', 'app')),
  token_hash text unique,
  conversation_id text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check ((channel = 'phone' and conversation_id is not null and token_hash is null)
      or (channel = 'app' and token_hash is not null))
);
create unique index sessions_phone_conversation on voice_private.sessions (conversation_id) where channel = 'phone';
alter table voice_private.sessions enable row level security;
revoke all on voice_private.sessions from public, anon, authenticated;
grant all on voice_private.sessions to service_role;

-- ---------------------------------------------------------------------------
-- Logs admins can read (Users page); only the server writes them.
-- ---------------------------------------------------------------------------

-- Every PIN try. result: ok, wrong (no match, or the caller's number doesn't
-- match the person's mobile), locked (refused unchecked: the number is locked
-- or the call already used its tries).
create table public.voice_pin_attempts (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  caller_number text,
  conversation_id text,
  result text not null check (result in ('ok', 'wrong', 'locked')),
  profile_id uuid references public.profiles (id) on delete set null
);
comment on table public.voice_pin_attempts is
  'Every staff phone PIN try (never the PIN). profile_id: who, when it passed.';
create index voice_pin_attempts_caller on public.voice_pin_attempts (caller_number, at desc);
create index voice_pin_attempts_conversation on public.voice_pin_attempts (conversation_id);
alter table public.voice_pin_attempts enable row level security;
create policy "voice_pin_attempts: admins read" on public.voice_pin_attempts
  for select to authenticated using (public.is_admin());
revoke all on public.voice_pin_attempts from anon;
grant select on public.voice_pin_attempts to authenticated;
grant all on public.voice_pin_attempts to service_role;

-- An admin unlocking a caller number: tries before this no longer count.
create table public.voice_unlocks (
  id bigint generated always as identity primary key,
  caller_number text not null check (caller_number ~ '^[0-9]{10}$'),
  at timestamptz not null default now(),
  unlocked_by uuid not null default auth.uid() references public.profiles (id)
);
alter table public.voice_unlocks enable row level security;
create policy "voice_unlocks: admins read" on public.voice_unlocks
  for select to authenticated using (public.is_admin());
create policy "voice_unlocks: admins add" on public.voice_unlocks
  for insert to authenticated with check (public.is_admin() and unlocked_by = auth.uid());
revoke all on public.voice_unlocks from anon;
grant select, insert on public.voice_unlocks to authenticated;
grant all on public.voice_unlocks to service_role;
create trigger voice_unlocks_audit after insert or update or delete on public.voice_unlocks
  for each row execute function public.audit_row();

-- Every voice tool call: who, which tool, phone or app, the conversation,
-- whether it worked, and a short detail (the question, for ask; why it was
-- refused). Never a PIN, token or secret.
create table public.voice_calls (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  tool text not null,
  channel text check (channel in ('phone', 'app')),
  conversation_id text,
  profile_id uuid references public.profiles (id) on delete set null,
  ok boolean not null,
  detail text
);
create index voice_calls_at on public.voice_calls (at desc);
alter table public.voice_calls enable row level security;
create policy "voice_calls: admins read" on public.voice_calls
  for select to authenticated using (public.is_admin());
revoke all on public.voice_calls from anon;
grant select on public.voice_calls to authenticated;
grant all on public.voice_calls to service_role;

-- ---------------------------------------------------------------------------
-- Server functions (service role only)
-- ---------------------------------------------------------------------------

-- Everyone who can be found by PIN: active, not Packing, with a PIN.
create or replace function public.voice_pin_hashes()
returns table (profile_id uuid, pin_hash text, mobile text, display_name text, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.profile_id, s.pin_hash, s.mobile, p.display_name, p.role
  from voice_private.staff_pins s
  join public.profiles p on p.id = s.profile_id
  where s.pin_hash is not null and p.active and p.role <> 'packing';
$$;

-- Set (p_hash) or remove (null) a person's PIN. Packing can't have one.
-- The audit log says a PIN was set or removed, never the hash.
create or replace function public.voice_set_pin(p_user uuid, p_hash text, p_by uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r text;
  had boolean;
begin
  select role into r from public.profiles where id = p_user;
  if r is null then raise exception 'That person isn''t in the list any more.'; end if;
  if p_hash is not null and r = 'packing' then raise exception 'Packing logins can''t have a phone PIN.'; end if;
  select pin_hash is not null into had from voice_private.staff_pins where profile_id = p_user;

  insert into voice_private.staff_pins (profile_id, pin_hash, pin_set_at, pin_set_by)
  values (p_user, p_hash, case when p_hash is null then null else now() end, case when p_hash is null then null else p_by end)
  on conflict (profile_id) do update set
    pin_hash = excluded.pin_hash, pin_set_at = excluded.pin_set_at,
    pin_set_by = excluded.pin_set_by, updated_at = now();

  insert into public.audit_log (table_name, row_id, action, old_data, new_data, user_id, source)
  values ('staff_pins', p_user::text, 'update',
    jsonb_build_object('pin', case when coalesce(had, false) then 'set' else 'none' end),
    jsonb_build_object('pin', case when p_hash is null then 'none' else 'set' end),
    p_by, 'Users: phone PIN');
end;
$$;

-- Set or clear a person's mobile number (10 digits).
create or replace function public.voice_set_mobile(p_user uuid, p_mobile text, p_by uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_m text;
begin
  if not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'That person isn''t in the list any more.';
  end if;
  select mobile into old_m from voice_private.staff_pins where profile_id = p_user;
  insert into voice_private.staff_pins (profile_id, mobile) values (p_user, p_mobile)
  on conflict (profile_id) do update set mobile = excluded.mobile, updated_at = now();
  insert into public.audit_log (table_name, row_id, action, old_data, new_data, user_id, source)
  values ('staff_pins', p_user::text, 'update', jsonb_build_object('mobile', old_m),
    jsonb_build_object('mobile', p_mobile), p_by, 'Users: mobile number');
end;
$$;

-- Start a voice session: a phone call verified by PIN (replacing any earlier
-- one for the same call) or an app session token's hash.
create or replace function public.voice_open_session(
  p_user uuid, p_channel text, p_token_hash text, p_conversation_id text, p_minutes int)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  until timestamptz := now() + make_interval(mins => p_minutes);
begin
  delete from voice_private.sessions where expires_at < now() - interval '1 day';
  if p_channel = 'phone' then
    delete from voice_private.sessions where channel = 'phone' and conversation_id = p_conversation_id;
  end if;
  insert into voice_private.sessions (profile_id, channel, token_hash, conversation_id, expires_at)
  values (p_user, p_channel, p_token_hash, p_conversation_id, until);
  return until;
end;
$$;

-- Who is calling: an app session by token hash, else a verified phone call by
-- conversation ID. Only live sessions of active people.
create or replace function public.voice_session_user(p_token_hash text, p_conversation_id text)
returns table (profile_id uuid, role text, display_name text, channel text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.role, p.display_name, s.channel
  from voice_private.sessions s
  join public.profiles p on p.id = s.profile_id and p.active
  where s.expires_at > now()
    and ((p_token_hash is not null and s.channel = 'app' and s.token_hash = p_token_hash)
      or (p_token_hash is null and p_conversation_id is not null and s.channel = 'phone'
          and s.conversation_id = p_conversation_id))
  order by s.created_at desc
  limit 1;
$$;

revoke execute on function public.voice_pin_hashes(), public.voice_set_pin(uuid, text, uuid),
  public.voice_set_mobile(uuid, text, uuid), public.voice_open_session(uuid, text, text, text, int),
  public.voice_session_user(text, text) from public, anon, authenticated;
grant execute on function public.voice_pin_hashes(), public.voice_set_pin(uuid, text, uuid),
  public.voice_set_mobile(uuid, text, uuid), public.voice_open_session(uuid, text, text, text, int),
  public.voice_session_user(text, text) to service_role;

-- For the Users page (admins): PIN set or not, when, and the mobile number.
create or replace function public.staff_voice_status()
returns table (profile_id uuid, pin_set boolean, pin_set_at timestamptz, mobile text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.profile_id, s.pin_hash is not null, s.pin_set_at, s.mobile
  from voice_private.staff_pins s
  where public.is_admin();
$$;
revoke execute on function public.staff_voice_status() from public, anon;
grant execute on function public.staff_voice_status() to authenticated, service_role;

-- A person moved to Packing loses their PIN; a person turned off or moved
-- to Packing loses their voice sessions.
create or replace function voice_private.profile_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role = 'packing' and old.role <> 'packing' then
    update voice_private.staff_pins set pin_hash = null, pin_set_at = null, pin_set_by = null, updated_at = now()
    where profile_id = new.id and pin_hash is not null;
  end if;
  if (not new.active and old.active) or new.role <> old.role then
    delete from voice_private.sessions where profile_id = new.id;
  end if;
  return new;
end;
$$;
create trigger profiles_voice after update of role, active on public.profiles
  for each row execute function voice_private.profile_changed();
