-- Voice orders (12/5/26 "Voice Order Tools and Draft Review"): the staff
-- voice agent takes weekly orders, which save as DRAFTS. A draft never counts
-- toward anything (lamb count, carcass balance, cut sheet, labels, packing,
-- invoices, Ask): it lives in its own table, which none of those read. An
-- admin approves it on Orders > Voice orders, which writes it through
-- set_order exactly as the order screen does; until then nothing changes.
--
-- Also: spoken names for products (product_aliases, editable in Setup), notes
-- for Kathy (voice_flags), and a customer setting, "voice orders: check with
-- Kathy" (customers.voice_check), on for Emerson.
--
-- Undo: supabase/rollback/20261216000100_revert.sql

-- ---------------------------------------------------------------------------
-- Spoken names for products ("BI legs", "cap-on racks")
-- ---------------------------------------------------------------------------
create table public.product_aliases (
  id uuid primary key default gen_random_uuid(),
  product_id text not null references public.products (id) on delete cascade,
  alias text not null check (length(btrim(alias)) between 2 and 60),
  created_at timestamptz not null default now()
);
create unique index product_aliases_alias on public.product_aliases (lower(btrim(alias)));
comment on table public.product_aliases is
  'Other names people say for a product, for voice orders. One name belongs to one product.';
alter table public.product_aliases enable row level security;
create policy "product_aliases: read" on public.product_aliases
  for select to authenticated using (public.is_active_user());
create policy "product_aliases: admins change" on public.product_aliases
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.product_aliases from anon;
grant select, insert, update, delete on public.product_aliases to authenticated;
grant all on public.product_aliases to service_role;
create trigger product_aliases_audit after insert or update or delete on public.product_aliases
  for each row execute function public.audit_row();

-- The names from the 12/5 prompt, where the product exists and is active.
insert into public.product_aliases (product_id, alias)
select v.product_id, v.alias
from (values
  ('cp-bi-legs', 'bone-in legs'), ('cp-bi-legs', 'bone in legs'),
  ('cp-bls-legs', 'BLS legs'), ('cp-bls-legs', 'boneless legs'),
  ('cp-short-loin', 'bone-in loin'), ('cp-short-loin', 'bone in loin'),
  ('cp-cap-on-rack', 'cap-on racks'), ('cp-cap-on-rack', 'cap on racks'),
  ('cp-bls-shoulder', 'BLS shoulder'), ('cp-bls-shoulder', 'boneless shoulder'),
  ('cp-boneless-loins', 'BLS loins'), ('cp-boneless-loins', 'boneless loins'),
  ('cp-le-trim', 'lean trim')
) as v(product_id, alias)
join public.products p on p.id = v.product_id and p.active
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- Customer setting: voice orders for this customer are checked with Kathy
-- ---------------------------------------------------------------------------
alter table public.customers add column voice_check boolean not null default false;
comment on column public.customers.voice_check is
  'Voice orders: the agent asks the caller to check with Kathy and leaves her a note (Emerson, 12/5/26).';
update public.customers set voice_check = true
where name = 'Emerson' and parent_customer_id is null and not voice_check;

-- ---------------------------------------------------------------------------
-- Voice drafts
-- ---------------------------------------------------------------------------
create table public.voice_drafts (
  id uuid primary key default gen_random_uuid(),
  week_id date not null references public.weeks (id),
  customer_id uuid not null references public.customers (id) on delete cascade,
  -- The whole intended order: [{ product_id, qty, unit }] (unit: the line's own).
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) > 0),
  readback text not null default '',
  channel text check (channel in ('phone', 'app')),
  conversation_id text,
  said_by uuid references public.profiles (id) on delete set null,
  said_by_name text not null default '',
  -- pending: waiting for review; approved; rejected; replaced (a newer draft
  -- for the same location and week came in).
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'replaced')),
  edited boolean not null default false,
  -- The saved order just before approval, to show what changed: [{ product_id, qty, unit }].
  before_lines jsonb,
  decided_at timestamptz,
  decided_by uuid,
  decided_by_name text,
  reason text,
  created_at timestamptz not null default now()
);
create unique index voice_drafts_one_pending on public.voice_drafts (week_id, customer_id) where status = 'pending';
create index voice_drafts_week on public.voice_drafts (week_id, created_at desc);
comment on table public.voice_drafts is
  'Orders taken by voice. Never counted until approved; approving writes them through set_order.';
alter table public.voice_drafts enable row level security;
create policy "voice_drafts: read" on public.voice_drafts
  for select to authenticated using ((select public.can_view_any(array['orders', 'calls', 'week'])));
revoke all on public.voice_drafts from anon;
grant select on public.voice_drafts to authenticated;
grant all on public.voice_drafts to service_role;
create trigger voice_drafts_audit after insert or update or delete on public.voice_drafts
  for each row execute function public.audit_row();

-- Notes for Kathy from the agent (Emerson requests, anything it wasn't sure of).
create table public.voice_flags (
  id uuid primary key default gen_random_uuid(),
  week_id date not null references public.weeks (id),
  customer_id uuid references public.customers (id) on delete set null,
  note text not null check (length(btrim(note)) > 0),
  channel text check (channel in ('phone', 'app')),
  conversation_id text,
  said_by uuid references public.profiles (id) on delete set null,
  said_by_name text not null default '',
  created_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid,
  done_by_name text
);
create index voice_flags_week on public.voice_flags (week_id, created_at desc);
alter table public.voice_flags enable row level security;
create policy "voice_flags: read" on public.voice_flags
  for select to authenticated using ((select public.can_view_any(array['orders', 'calls', 'week'])));
revoke all on public.voice_flags from anon;
grant select on public.voice_flags to authenticated;
grant all on public.voice_flags to service_role;
create trigger voice_flags_audit after insert or update or delete on public.voice_flags
  for each row execute function public.audit_row();

-- ---------------------------------------------------------------------------
-- For the voice routes (service role only)
-- ---------------------------------------------------------------------------

-- What a person may do in an area (0 off, 1 view, 2 change): as perm(), for
-- a given person instead of the signed-in one.
create or replace function public.voice_perm(p_user uuid, p_area text)
returns smallint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when p.role = 'admin' then 2
      else least(
        coalesce(
          (select u.level from public.user_permissions u where u.user_id = p.id and u.area = p_area),
          (select r.level from public.role_permissions r where r.role = p.role and r.area = p_area),
          0),
        case when p_area = 'downloads' then 1 else 2 end)
    end
    from public.profiles p
    where p.id = p_user and p.active
  ), 0)::smallint;
$$;

-- Save a draft: the whole intended order for one location and week. A
-- pending draft for the same location and week is replaced.
create or replace function public.voice_save_draft(
  p_week date, p_customer uuid, p_lines jsonb, p_readback text,
  p_user uuid, p_channel text, p_conversation_id text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text;
begin
  select display_name into v_name from public.profiles where id = p_user;
  perform set_config('uvl.source', 'voice: save_draft_order', true);
  insert into public.weeks (id) values (p_week) on conflict (id) do nothing;
  update public.voice_drafts set status = 'replaced', decided_at = now()
  where week_id = p_week and customer_id = p_customer and status = 'pending';
  insert into public.voice_drafts (week_id, customer_id, lines, readback, channel, conversation_id, said_by, said_by_name)
  values (p_week, p_customer, p_lines, coalesce(p_readback, ''), p_channel, p_conversation_id, p_user, coalesce(v_name, ''))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.voice_add_flag(
  p_week date, p_customer uuid, p_note text, p_user uuid, p_channel text, p_conversation_id text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_name text;
begin
  select display_name into v_name from public.profiles where id = p_user;
  perform set_config('uvl.source', 'voice: flag_for_kathy', true);
  insert into public.weeks (id) values (p_week) on conflict (id) do nothing;
  insert into public.voice_flags (week_id, customer_id, note, channel, conversation_id, said_by, said_by_name)
  values (p_week, p_customer, left(btrim(p_note), 1000), p_channel, p_conversation_id, p_user, coalesce(v_name, ''))
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.voice_perm(uuid, text),
  public.voice_save_draft(date, uuid, jsonb, text, uuid, text, text),
  public.voice_add_flag(date, uuid, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.voice_perm(uuid, text),
  public.voice_save_draft(date, uuid, jsonb, text, uuid, text, text),
  public.voice_add_flag(date, uuid, text, uuid, text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Review (signed-in people)
-- ---------------------------------------------------------------------------

-- Approve a draft: it replaces the location's order for that week, through
-- set_order. Admins only for now (the 12/5 prompt: owners; whether Chris may
-- too is Lucas's call). p_edited: approved to be changed on the order screen next.
create or replace function public.approve_voice_draft(p_id uuid, p_edited boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.voice_drafts;
  v_before jsonb;
  v_lines jsonb := '{}'::jsonb;
  v_units jsonb := '{}'::jsonb;
  l jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only admins can approve voice orders.' using errcode = '42501';
  end if;
  select * into d from public.voice_drafts where id = p_id for update;
  if d.id is null then raise exception 'That voice order isn''t there any more.'; end if;
  if d.status <> 'pending' then raise exception 'That voice order was already %.', d.status; end if;

  select coalesce(jsonb_agg(jsonb_build_object('product_id', ol.product_id, 'qty', ol.qty, 'unit', coalesce(ol.unit, p.unit)) order by p.sort), '[]'::jsonb)
  into v_before
  from public.orders o
  join public.order_lines ol on ol.order_id = o.id
  join public.products p on p.id = ol.product_id
  where o.week_id = d.week_id and o.customer_id = d.customer_id;

  for l in select * from jsonb_array_elements(d.lines) loop
    v_lines := v_lines || jsonb_build_object(l ->> 'product_id', (l ->> 'qty')::numeric);
    v_units := v_units || jsonb_build_object(l ->> 'product_id', l ->> 'unit');
  end loop;

  perform set_config('uvl.source', 'Voice orders: approve', true);
  perform public.set_order(d.week_id, d.customer_id, 'ordered', null, v_lines, v_units);

  update public.voice_drafts set
    status = 'approved', edited = coalesce(p_edited, false), before_lines = v_before,
    decided_at = now(), decided_by = auth.uid(),
    decided_by_name = (select display_name from public.profiles where id = auth.uid())
  where id = p_id;
end;
$$;

create or replace function public.reject_voice_draft(p_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if not public.is_admin() then
    raise exception 'Only admins can reject voice orders.' using errcode = '42501';
  end if;
  select status into v_status from public.voice_drafts where id = p_id for update;
  if v_status is null then raise exception 'That voice order isn''t there any more.'; end if;
  if v_status <> 'pending' then raise exception 'That voice order was already %.', v_status; end if;
  update public.voice_drafts set
    status = 'rejected', reason = nullif(btrim(coalesce(p_reason, '')), ''),
    decided_at = now(), decided_by = auth.uid(),
    decided_by_name = (select display_name from public.profiles where id = auth.uid())
  where id = p_id;
end;
$$;

-- Mark a note for Kathy done (or not). Anyone who can change orders or calls.
create or replace function public.set_voice_flag_done(p_id uuid, p_done boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (public.can_change('orders') or public.can_change('calls')) then
    raise exception 'You can''t change orders.' using errcode = '42501';
  end if;
  update public.voice_flags set
    done_at = case when p_done then now() else null end,
    done_by = case when p_done then auth.uid() else null end,
    done_by_name = case when p_done then (select display_name from public.profiles where id = auth.uid()) else null end
  where id = p_id;
  if not found then raise exception 'That note isn''t there any more.'; end if;
end;
$$;

revoke execute on function public.approve_voice_draft(uuid, boolean), public.reject_voice_draft(uuid, text),
  public.set_voice_flag_done(uuid, boolean) from public, anon;
grant execute on function public.approve_voice_draft(uuid, boolean), public.reject_voice_draft(uuid, text),
  public.set_voice_flag_done(uuid, boolean) to authenticated;
