-- Undoes 20261208000100_party_documents.sql. Every party and location goes
-- back to the default documents; the ticks and reasons are lost (the audit
-- log keeps them).

alter publication supabase_realtime drop table public.party_documents;
drop table if exists public.party_documents;
