-- Undoes 20261210000100_document_packages.sql. The record of saved PDFs goes
-- (the audit log keeps who saved what, and when). The files in the
-- shipping-docs bucket are left in place: delete them in the Supabase
-- dashboard (Storage) if they're no longer wanted; the bucket can't be
-- dropped while it holds files.

do $$
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  drop policy if exists "shipping-docs: read" on storage.objects;
  drop policy if exists "shipping-docs: add" on storage.objects;
  -- Supabase may refuse deleting from its storage tables in SQL: then the empty bucket stays (harmless).
  begin
    delete from storage.buckets where id = 'shipping-docs' and not exists (select 1 from storage.objects where bucket_id = 'shipping-docs');
  exception when others then
    raise notice 'shipping-docs bucket left in place: %', sqlerrm;
  end;
end $$;

alter publication supabase_realtime drop table public.document_packages;
drop table if exists public.document_packages;
