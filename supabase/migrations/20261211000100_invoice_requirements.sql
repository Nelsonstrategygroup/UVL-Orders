-- Customer invoice requirements (12/9/26 prompt, revised 12/10; Lucas's
-- answers 12/9). Some customers need things on their invoices: PCC wants its
-- own item numbers and names, our vendor number, the store name and number,
-- a country of origin line, cases and pounds totals and a Received by line.
-- These are settings on the customer, used by one shared invoice layout.
-- Nothing in the code is written for one customer.
--
-- Adds:
-- 1. customer_invoice_requirements: one row per customer (a chain, or a
--    location). Every setting may be blank: a location's blank setting uses
--    its chain's, a chain's blank uses the default (all off; rounding each
--    line; supplier UVL). Store name and number live on each location.
--    Changed by admins only; every change is in the audit log (who, when,
--    old and new).
-- 2. customer_item_codes: a customer's own item number and name for one of
--    our products. One active row per customer and product. Never deleted
--    from the app: turned off instead (no delete grant or policy).
-- 3. invoices.requirements: the settings and item codes as they were when
--    the invoice was finalized, so a finalized invoice never changes when a
--    setting does. Cleared if the invoice goes back to a draft.
-- 4. invoice_requirements_for(): the settings for one location, worked out
--    as the app does (lib/calc/invoiceRequirements.ts).
-- 5. print_warning_overrides: "print anyway" with a reason, for a warning
--    on the print pages (first: an invoice line with no customer item code).
--    Kept, never changed or deleted.
--
-- Data: PCC's settings (vendor number copied from its party, 212689) and
-- each PCC store's name and number as PCC's invoices print them
-- ("GREENLAKE", "009"). The 24-hour adjustment note goes into the invoice
-- footer if the footer is blank. PCC's item code list is NOT loaded here:
-- it waits for Lucas's OK.
--
-- No order, box, line, price or finalized invoice changes. Foreign keys:
-- customer_invoice_requirements -> customers, customer_item_codes ->
-- customers and -> products, print_warning_overrides -> weeks. None of these
-- pairs is linked twice.
--
-- Undo: supabase/rollback/20261211000100_revert.sql

-- ---------------------------------------------------------------------------
-- 1. Settings on the customer
-- ---------------------------------------------------------------------------
create table public.customer_invoice_requirements (
  customer_id uuid primary key references public.customers (id) on delete cascade,
  use_item_codes boolean,
  vendor_number text check (vendor_number is null or vendor_number = btrim(vendor_number)),
  print_store boolean,
  -- On a location: as the customer prints it ("GREENLAKE", "009").
  store_name text check (store_name is null or store_name = btrim(store_name)),
  store_number text check (store_number is null or store_number = btrim(store_number)),
  origin_on boolean,
  origin_text text check (origin_text is null or origin_text = btrim(origin_text)),
  origin_highlight boolean,
  show_cases boolean,
  -- Only one way so far: each line rounded to the cent, total = sum of lines.
  rounding text check (rounding is null or rounding in ('line')),
  supplier text check (supplier is null or supplier = btrim(supplier)),
  received_by boolean,
  -- The name after TO: on the invoice. Blank: the customer's name.
  bill_to_name text check (bill_to_name is null or bill_to_name = btrim(bill_to_name)),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
comment on table public.customer_invoice_requirements is
  'What a customer needs on its invoices (12/9/26). Blank on a location: its chain''s. Blank on a chain: the default (off; rounding each line; supplier UVL).';

create trigger customer_invoice_requirements_updated_at before update on public.customer_invoice_requirements
  for each row execute function public.set_updated_at();
create trigger customer_invoice_requirements_audit after insert or update or delete on public.customer_invoice_requirements
  for each row execute function public.audit_row('customer_id');

alter table public.customer_invoice_requirements enable row level security;
create policy "customer_invoice_requirements: read" on public.customer_invoice_requirements for select to authenticated
  using ((select public.can_view_any(array['invoices', 'prices', 'customers', 'downloads'])));
create policy "customer_invoice_requirements: add" on public.customer_invoice_requirements for insert to authenticated
  with check ((select public.is_admin()));
create policy "customer_invoice_requirements: change" on public.customer_invoice_requirements for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.customer_invoice_requirements from anon;
grant select, insert, update on public.customer_invoice_requirements to authenticated;
grant all on public.customer_invoice_requirements to service_role;
alter publication supabase_realtime add table public.customer_invoice_requirements;

comment on column public.parties.vendor_number is
  'No longer used (12/9/26): the vendor number is an invoice setting on the customer (customer_invoice_requirements). Kept for history.';

-- ---------------------------------------------------------------------------
-- 2. Customer item codes
-- ---------------------------------------------------------------------------
create table public.customer_item_codes (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  product_id text not null references public.products (id) on delete restrict,
  -- Text: keeps leading zeros.
  item_no text not null check (btrim(item_no) <> '' and item_no = btrim(item_no) and length(item_no) <= 30),
  item_name text not null check (btrim(item_name) <> '' and item_name = btrim(item_name) and length(item_name) <= 120),
  active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  updated_at timestamptz
);
comment on table public.customer_item_codes is
  'A customer''s own item number and name for one of our products, printed on its invoices when Use customer item codes is on (12/9/26). Turned off, never deleted.';
create unique index customer_item_codes_one_active on public.customer_item_codes (customer_id, product_id) where active;
create index customer_item_codes_customer_idx on public.customer_item_codes (customer_id);

create or replace function public.customer_item_codes_stamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end;
$$;
create trigger customer_item_codes_stamp before update on public.customer_item_codes
  for each row execute function public.customer_item_codes_stamp();
create trigger customer_item_codes_audit after insert or update or delete on public.customer_item_codes
  for each row execute function public.audit_row();

alter table public.customer_item_codes enable row level security;
create policy "customer_item_codes: read" on public.customer_item_codes for select to authenticated
  using ((select public.can_view_any(array['invoices', 'prices', 'customers', 'downloads'])));
create policy "customer_item_codes: add" on public.customer_item_codes for insert to authenticated
  with check ((select public.is_admin()));
create policy "customer_item_codes: change" on public.customer_item_codes for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.customer_item_codes from anon;
grant select, insert, update on public.customer_item_codes to authenticated;
grant all on public.customer_item_codes to service_role;
alter publication supabase_realtime add table public.customer_item_codes;

-- ---------------------------------------------------------------------------
-- 3 and 4. The settings for one location, and kept on a finalized invoice
-- ---------------------------------------------------------------------------
create or replace function public.invoice_requirements_for(p_customer uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_chain uuid;
  l public.customer_invoice_requirements;
  c public.customer_invoice_requirements;
  v_codes jsonb;
begin
  select parent_customer_id into v_chain from public.customers where id = p_customer;
  select * into l from public.customer_invoice_requirements where customer_id = p_customer;
  if v_chain is not null then
    select * into c from public.customer_invoice_requirements where customer_id = v_chain;
  end if;
  -- The location's own code for a product, else its chain's.
  select coalesce(jsonb_object_agg(x.product_id, jsonb_build_object('no', x.item_no, 'name', x.item_name)), '{}'::jsonb)
  into v_codes
  from (
    select distinct on (k.product_id) k.product_id, k.item_no, k.item_name
    from public.customer_item_codes k
    where k.active and (k.customer_id = p_customer or k.customer_id = v_chain)
    order by k.product_id, (k.customer_id = p_customer) desc
  ) x;
  return jsonb_build_object(
    'use_item_codes', coalesce(l.use_item_codes, c.use_item_codes, false),
    'vendor_number', coalesce(nullif(l.vendor_number, ''), nullif(c.vendor_number, ''), ''),
    'print_store', coalesce(l.print_store, c.print_store, false),
    'store_name', coalesce(l.store_name, ''),
    'store_number', coalesce(l.store_number, ''),
    'origin_on', coalesce(l.origin_on, c.origin_on, false),
    'origin_text', coalesce(nullif(l.origin_text, ''), nullif(c.origin_text, ''), ''),
    'origin_highlight', coalesce(l.origin_highlight, c.origin_highlight, false),
    'show_cases', coalesce(l.show_cases, c.show_cases, false),
    'rounding', coalesce(l.rounding, c.rounding, 'line'),
    'supplier', coalesce(nullif(l.supplier, ''), nullif(c.supplier, ''), 'UVL'),
    'received_by', coalesce(l.received_by, c.received_by, false),
    'bill_to_name', coalesce(nullif(l.bill_to_name, ''), nullif(c.bill_to_name, ''), ''),
    'codes', v_codes
  );
end;
$$;
revoke execute on function public.invoice_requirements_for(uuid) from public, anon;
grant execute on function public.invoice_requirements_for(uuid) to authenticated, service_role;

alter table public.invoices add column requirements jsonb;
comment on column public.invoices.requirements is
  'The customer''s invoice requirements and item codes when finalized (invoice_requirements_for()). Null on drafts and on invoices finalized before 12/9/26.';

-- Kept when finalized (status leaves draft), cleared if it goes back to a
-- draft. Status only changes inside the invoice functions (invoices_guard).
create or replace function public.invoices_keep_requirements()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'draft' and new.status <> 'draft' and new.requirements is null then
    new.requirements := public.invoice_requirements_for(new.customer_id);
  elsif new.status = 'draft' and old.status <> 'draft' then
    new.requirements := null;
  end if;
  return new;
end;
$$;
create trigger invoices_keep_requirements before update of status on public.invoices
  for each row execute function public.invoices_keep_requirements();

-- ---------------------------------------------------------------------------
-- 5. Print anyway, with a reason
-- ---------------------------------------------------------------------------
create table public.print_warning_overrides (
  id uuid primary key default gen_random_uuid(),
  week_id date not null references public.weeks (id) on delete restrict,
  -- What was warned about: 'no_item_code'.
  kind text not null check (kind in ('no_item_code')),
  -- Which one: for no_item_code, "<location id>:<product id>".
  key text not null check (btrim(key) <> ''),
  -- What the warning said, as shown.
  message text not null default '',
  reason text not null check (btrim(reason) <> ''),
  created_by uuid default auth.uid(),
  created_by_name text not null default '',
  created_at timestamptz not null default now()
);
comment on table public.print_warning_overrides is
  'A print-page warning someone chose to print past, with their reason (12/9/26). Never changed or deleted.';
create unique index print_warning_overrides_one on public.print_warning_overrides (week_id, kind, key);

create or replace function public.print_warning_overrides_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.created_by := auth.uid();
  new.created_by_name := coalesce((select p.display_name from public.profiles p where p.id = auth.uid()), '');
  new.created_at := now();
  return new;
end;
$$;
create trigger print_warning_overrides_stamp before insert on public.print_warning_overrides
  for each row execute function public.print_warning_overrides_stamp();
create trigger print_warning_overrides_audit after insert or update or delete on public.print_warning_overrides
  for each row execute function public.audit_row();

alter table public.print_warning_overrides enable row level security;
create policy "print_warning_overrides: read" on public.print_warning_overrides for select to authenticated
  using ((select public.can_view_any(array['invoices', 'downloads'])));
create policy "print_warning_overrides: add" on public.print_warning_overrides for insert to authenticated
  with check ((select public.can_change('invoices')));
revoke all on public.print_warning_overrides from anon;
grant select, insert on public.print_warning_overrides to authenticated;
grant all on public.print_warning_overrides to service_role;
alter publication supabase_realtime add table public.print_warning_overrides;

-- ---------------------------------------------------------------------------
-- Data: PCC's settings and store names (Lucas, 12/9/26)
-- ---------------------------------------------------------------------------
-- The chain that bills for its stores and has the PCC vendor number on its party.
insert into public.customer_invoice_requirements (
  customer_id, use_item_codes, vendor_number, print_store, origin_on, origin_text, origin_highlight,
  show_cases, rounding, supplier, received_by, bill_to_name)
select c.id, true, p.vendor_number, true, true, 'C.O. USA', true, true, 'line', 'UVL', true, 'PCC MARKETS'
from public.customers c
join public.parties p on p.id = c.party_id
where c.parent_customer_id is null and c.name = 'PCC' and p.vendor_number <> ''
on conflict (customer_id) do nothing;

-- Each PCC store: its name as PCC prints it (Green Lake is "GREENLAKE" on
-- PCC's invoices; the rest in capitals until PCC says otherwise) and its
-- number as three digits ("#09" -> "009").
insert into public.customer_invoice_requirements (customer_id, store_name, store_number)
select s.id,
  case when btrim(regexp_replace(s.name, '^#\d+\s*', '')) = 'Green Lake' then 'GREENLAKE'
       else upper(btrim(regexp_replace(s.name, '^#\d+\s*', ''))) end,
  lpad(substring(s.name from '^#(\d+)'), 3, '0')
from public.customers s
join public.customers c on c.id = s.parent_customer_id
where c.name = 'PCC' and c.parent_customer_id is null and s.name ~ '^#\d+'
on conflict (customer_id) do nothing;

-- The 24-hour adjustment note, at the bottom of every invoice (PCC's
-- invoice; proposed 12/2/26), only if the footer is still blank.
update public.invoice_settings
set invoice_note = 'Please report any adjustments (credits, product not invoiced or other issues) within 24hrs to Office@UmpquaValleyLamb.com or 541.530.8952.'
where btrim(invoice_note) = '';
