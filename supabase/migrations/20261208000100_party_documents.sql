-- Who gets which shipping documents (12/2/26 plan B4; 12/8/26 prompt: one PDF
-- per party). One row per recipient and document, only where it differs from
-- the default worked out in lib/calc/shippingDocs.ts:
--   a party: bol (default yes when it's on a route leg), pallet_labels (no),
--     packing_lists for the locations on its routes (yes when a route ends
--     at it), invoices of those locations (no);
--   a location: its own packing_lists and invoices (yes).
-- Invoices to a party (not the bill-to) need a reason: the 12/2 price rule.
-- Every change is in the audit log (who, when, old, new).
--
-- Starting row: Peterson gets the pallet labels (12/8/26 prompt).
--
-- New table only; changes no order, box, pallet, invoice or price. Foreign
-- keys: party_documents -> parties, party_documents -> customers (neither
-- pair had a link before; no table is linked twice).
--
-- Undo: supabase/rollback/20261208000100_revert.sql

create table public.party_documents (
  id uuid primary key default gen_random_uuid(),
  party_id uuid references public.parties (id) on delete cascade,
  customer_id uuid references public.customers (id) on delete cascade,
  kind text not null check (kind in ('bol', 'pallet_labels', 'packing_lists', 'invoices')),
  gets boolean not null,
  reason text not null default '',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  -- Exactly one recipient: a party or a location.
  check (num_nonnulls(party_id, customer_id) = 1),
  -- A location gets only its own packing list and invoice.
  check (customer_id is null or kind in ('packing_lists', 'invoices')),
  -- Prices to a party only with a reason.
  check (not (party_id is not null and kind = 'invoices' and gets and btrim(reason) = ''))
);
comment on table public.party_documents is
  'Shipping documents a party or location gets, where it differs from the default (lib/calc/shippingDocs.ts). Invoices to a party need a reason (price rule, 12/2/26).';
create unique index party_documents_party_uq on public.party_documents (party_id, kind) where party_id is not null;
create unique index party_documents_customer_uq on public.party_documents (customer_id, kind) where customer_id is not null;

create trigger party_documents_updated_at before update on public.party_documents
  for each row execute function public.set_updated_at();
create trigger party_documents_audit after insert or update or delete on public.party_documents
  for each row execute function public.audit_row();

alter table public.party_documents enable row level security;
revoke all on public.party_documents from anon;
grant select, insert, update, delete on public.party_documents to authenticated;
grant all on public.party_documents to service_role;
alter publication supabase_realtime add table public.party_documents;

-- Read: as parties. Change: as parties (Customers or Setup change).
create policy "party_documents: read" on public.party_documents for select to authenticated
  using ((select public.can_view_any(array['customers', 'calls', 'orders', 'week', 'cutsheet', 'packing', 'downloads', 'setup', 'trucks', 'invoices', 'pnl'])));
create policy "party_documents: change" on public.party_documents for all to authenticated
  using ((select public.can_change('customers') or public.can_change('setup')))
  with check ((select public.can_change('customers') or public.can_change('setup')));

do $$
begin
  perform set_config('uvl.source', 'party documents (Lucas 12/8/26)', true);
  insert into public.party_documents (party_id, kind, gets)
  select id, 'pallet_labels', true from public.parties where code = 'PET' or name = 'Peterson'
  on conflict do nothing;
end $$;
