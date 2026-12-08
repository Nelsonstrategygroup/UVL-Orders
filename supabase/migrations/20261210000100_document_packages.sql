-- Saved copies of shipping document PDFs (12/8/26 prompt, Part 4; stage D).
-- Saving a party's or location's PDF counts as sending it: the app keeps the
-- file (private storage bucket "shipping-docs"), records who and when, and
-- the page shows "PDF saved [name], [time]". Saving again after anything on
-- the pages changed (a scan, a route, a setting) makes a new version, named
-- "Revised", and keeps the old one. Saving with nothing changed makes no new
-- version. content_hash is a fingerprint of the text on every page.
--
-- Copies are never changed or deleted from the app: no update or delete
-- policy on the table or the files.
--
-- Read: whoever sees Reports or Invoices (as the Shipping documents page).
-- Add: whoever changes Invoices (the Accountant, admins; Lucas 12/2/26 Q10).
-- The files are drawn on the server with the person's own session.
--
-- New table and bucket only; changes no order, box, pallet, invoice or price.
-- Foreign keys: document_packages -> weeks, -> parties, -> customers (no
-- pair had a link before; no table is linked twice).
--
-- Undo: supabase/rollback/20261210000100_revert.sql

create table public.document_packages (
  id uuid primary key default gen_random_uuid(),
  week_id date not null references public.weeks (id) on delete restrict,
  party_id uuid references public.parties (id) on delete restrict,
  customer_id uuid references public.customers (id) on delete restrict,
  -- 1 the first save; 2 and on are "Revised".
  version int not null check (version > 0),
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  file_name text not null check (btrim(file_name) <> ''),
  -- Where the file is in the "shipping-docs" bucket.
  storage_path text not null unique,
  pages int not null check (pages > 0),
  bytes int not null check (bytes > 0),
  -- What it held, in words ("Bill of lading 3006-PP-3, 17 packing lists").
  summary text not null default '',
  saved_by uuid default auth.uid(),
  saved_by_name text not null default '',
  saved_at timestamptz not null default now(),
  -- Exactly one recipient: a party or a location.
  check (num_nonnulls(party_id, customer_id) = 1)
);
comment on table public.document_packages is
  'Saved copies of a party''s or location''s shipping documents PDF, per week, by version (12/8/26). The file is in the private shipping-docs bucket. Never changed or deleted.';
create unique index document_packages_party_uq on public.document_packages (week_id, party_id, version) where party_id is not null;
create unique index document_packages_customer_uq on public.document_packages (week_id, customer_id, version) where customer_id is not null;
create index document_packages_week_idx on public.document_packages (week_id);

create trigger document_packages_audit after insert or update or delete on public.document_packages
  for each row execute function public.audit_row();

alter table public.document_packages enable row level security;
revoke all on public.document_packages from anon;
grant select, insert on public.document_packages to authenticated;
grant all on public.document_packages to service_role;
alter publication supabase_realtime add table public.document_packages;

create policy "document_packages: read" on public.document_packages for select to authenticated
  using ((select public.can_view_any(array['downloads', 'invoices'])));
create policy "document_packages: add" on public.document_packages for insert to authenticated
  with check ((select public.can_change('invoices')) and saved_by = auth.uid());

-- The files: private; read as the table, add as the table, never changed or deleted.
do $$
begin
  if to_regclass('storage.buckets') is null then
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('shipping-docs', 'shipping-docs', false, 26214400, array['application/pdf'])
  on conflict (id) do nothing;
  execute $p$
    create policy "shipping-docs: read" on storage.objects for select to authenticated
      using (bucket_id = 'shipping-docs' and (select public.can_view_any(array['downloads', 'invoices'])))
  $p$;
  execute $p$
    create policy "shipping-docs: add" on storage.objects for insert to authenticated
      with check (bucket_id = 'shipping-docs' and (select public.can_change('invoices')))
  $p$;
end $$;
