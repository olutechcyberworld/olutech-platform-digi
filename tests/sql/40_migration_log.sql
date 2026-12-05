-- Migration log tests. Everything runs in one transaction that is rolled back.
\set ON_ERROR_STOP on
begin;

do $$
declare n int;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.applied_migrations'::regclass) then
    raise exception 'FAIL: row-level security is off on applied_migrations';
  end if;
  raise notice 'PASS 8a row-level security is on';

  if has_table_privilege('anon', 'public.applied_migrations', 'select')
     or has_table_privilege('authenticated', 'public.applied_migrations', 'select')
     or has_table_privilege('anon', 'public.applied_migrations', 'insert')
     or has_table_privilege('authenticated', 'public.applied_migrations', 'insert') then
    raise exception 'FAIL: a browser-facing role can reach applied_migrations';
  end if;
  raise notice 'PASS 8b anon and authenticated have no privileges on the log';

  if not has_table_privilege('service_role', 'public.applied_migrations', 'select') then
    raise exception 'FAIL: the server layer cannot read the log';
  end if;
  raise notice 'PASS 8c the server layer can read the log';

  select count(*) into n from public.applied_migrations where filename in (
    '20261122000100_foundation.sql', '20261126000100_staff_and_catalogue.sql',
    '20261126000200_tickets_money_documents.sql', '20261126000300_policies_and_grants.sql',
    '20261126000400_seed_reference.sql', '20261127000100_fix_email_confirmation_timing.sql',
    '20261130000100_migration_log.sql');
  if n <> 7 then raise exception 'FAIL: expected 7 known files in the log, found %', n; end if;
  raise notice 'PASS 8d the log lists the six earlier files and itself';

  begin
    insert into public.applied_migrations (filename) values ('20261130000100_migration_log.sql');
    raise exception 'FAIL: a filename was recorded twice';
  exception when unique_violation then
    raise notice 'PASS 8e a filename cannot be recorded twice';
  end;
end $$;

rollback;
do $$ begin raise notice 'ALL MIGRATION-LOG TESTS PASSED'; end $$;
