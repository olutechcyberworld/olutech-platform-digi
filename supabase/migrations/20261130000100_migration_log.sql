-- Phase 3, part 1: a log of which migration files have been applied.
-- Migrations are run by hand in the Supabase SQL editor, which keeps no history of its own, so the database records it.
-- Safe to run twice. Wrapped in a transaction so a failure leaves nothing half-applied.
begin;

create table if not exists public.applied_migrations (
  filename   text primary key,
  applied_at timestamptz not null default now(),
  note       text
);

-- Closed to every browser-facing role. Only the server layer (service role) and the SQL editor can read it.
alter table public.applied_migrations enable row level security;
revoke all on public.applied_migrations from public, anon, authenticated;

-- The six files applied before this log existed (confirmed by the owner on 27 and 30 November 2026).
insert into public.applied_migrations (filename, note) values
  ('20261122000100_foundation.sql',                      'recorded retroactively'),
  ('20261126000100_staff_and_catalogue.sql',             'recorded retroactively'),
  ('20261126000200_tickets_money_documents.sql',         'recorded retroactively'),
  ('20261126000300_policies_and_grants.sql',             'recorded retroactively'),
  ('20261126000400_seed_reference.sql',                  'recorded retroactively'),
  ('20261127000100_fix_email_confirmation_timing.sql',   'recorded retroactively')
on conflict (filename) do nothing;

-- Every later migration ends with a line like this one.
insert into public.applied_migrations (filename) values ('20261130000100_migration_log.sql')
on conflict (filename) do nothing;

commit;
