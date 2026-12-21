#!/usr/bin/env bash
# Proves that patch 0017 upgrades a database that already holds staff assignments in both doors, which the ordinary SQL
# suites cannot show (they build the finished schema from empty). It builds a THROWAWAY database up to patch 0013, adds
# people with roles in both doors and a research-door service, then applies the door-removal migration TWICE.
# Usage: TEST_DATABASE_URL=postgres://user:pass@localhost:5432/dh_upgrade ./scripts/test-door-removal-upgrade.sh
# The database must be empty. Create one first, for example: createdb dh_upgrade
set -euo pipefail

: "${TEST_DATABASE_URL:?Set TEST_DATABASE_URL to an empty, throwaway Postgres database.}"
case "$TEST_DATABASE_URL" in
  *supabase.co*|*supabase.com*) echo "Refusing to run against a Supabase-hosted database." >&2; exit 1 ;;
esac

cd "$(dirname "$0")/.."
run() { psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@"; }
LAST_OLD=20261211000100_staff_team_and_doors.sql
NEW=20261220000100_remove_door_model.sql

run -f tests/sql/00_supabase_stubs.sql
for f in supabase/migrations/*.sql; do
  [ "$(basename "$f")" = "$NEW" ] && continue
  run -f "$f"
done

# The state a live project could be in: an operator in both doors, a person who is operator in one door and reviewer in the
# other, a reviewer in one door only, an admin, a request of each door, and a service that sits in door 2.
run <<'SQL'
insert into public.staff_users (id, email, full_name, role) values
  ('00000000-0000-4000-8000-0000000000a1', 'both@staff.test',   'Both Doors',   'operator'),
  ('00000000-0000-4000-8000-0000000000a2', 'mixed@staff.test',  'Mixed Person', 'operator'),
  ('00000000-0000-4000-8000-0000000000a3', 'rev@staff.test',    'Reviewer',     'reviewer'),
  ('00000000-0000-4000-8000-0000000000a4', 'admin@staff.test',  'Admin',        'admin')
on conflict (email) do nothing;
delete from public.staff_assignments where staff_id in (select id from public.staff_users where email in ('both@staff.test', 'mixed@staff.test', 'rev@staff.test'));
insert into public.staff_assignments (staff_id, role, door) values
  ('00000000-0000-4000-8000-0000000000a1', 'operator', 1), ('00000000-0000-4000-8000-0000000000a1', 'operator', 2),
  ('00000000-0000-4000-8000-0000000000a2', 'operator', 1), ('00000000-0000-4000-8000-0000000000a2', 'reviewer', 2),
  ('00000000-0000-4000-8000-0000000000a3', 'reviewer', 2);
insert into public.services (id, category_id, slug, service_class, status, door)
  select '00000000-0000-4000-8000-0000000000b2', id, 'research-example', 'remote', 'draft', 2 from public.service_categories where slug = 'cvs-and-letters';
SQL

before_services=$(psql "$TEST_DATABASE_URL" -Atq -c "select count(*) from public.services")
before_staff=$(psql "$TEST_DATABASE_URL" -Atq -c "select count(*) from public.staff_users")

run -f "supabase/migrations/$NEW"
run -f "supabase/migrations/$NEW"     # safe to run twice

run <<SQL
do \$\$
declare v text; n int;
begin
  -- Rows that differed only by door collapsed; each person keeps every role they held.
  select string_agg(s.email || '=' || a.role, ',' order by s.email, a.role) into v
    from public.staff_assignments a join public.staff_users s on s.id = a.staff_id;
  if v is distinct from 'both@staff.test=operator,mixed@staff.test=operator,mixed@staff.test=reviewer,rev@staff.test=reviewer' then
    raise exception 'FAIL: assignments after the upgrade were: %', v;
  end if;
  -- The role summary is unchanged by the collapse.
  select string_agg(email || '=' || role, ',' order by email) into v from public.staff_users where email in ('both@staff.test', 'mixed@staff.test', 'rev@staff.test', 'admin@staff.test');
  if v is distinct from 'admin@staff.test=admin,both@staff.test=operator,mixed@staff.test=operator,rev@staff.test=reviewer' then
    raise exception 'FAIL: the summary roles after the upgrade were: %', v;
  end if;
  -- A person holds a role once.
  begin
    insert into public.staff_assignments (staff_id, role) values ('00000000-0000-4000-8000-0000000000a1', 'operator');
    raise exception 'FAIL: a duplicate assignment was accepted';
  exception when unique_violation then null; end;
  -- No service was lost, and the door column is gone from everywhere in the public schema.
  if (select count(*) from public.services) <> $before_services then raise exception 'FAIL: services changed'; end if;
  if (select count(*) from public.staff_users) <> $before_staff then raise exception 'FAIL: staff changed'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and column_name = 'door') then raise exception 'FAIL: a door column is still there'; end if;
  -- The log has the migration once, although it ran twice.
  select count(*) into n from public.applied_migrations where filename = '$NEW';
  if n <> 1 then raise exception 'FAIL: the migration is logged % times', n; end if;
  -- The views answer visitors, and visitors can read nothing more than before.
  set local role anon;
  perform count(*) from public.available_services;
  perform count(*) from public.current_prices;
  begin perform count(*) from public.current_prices_all; raise exception 'FAIL: current_prices_all is readable by a visitor';
  exception when insufficient_privilege then null; end;
  reset role;
  raise notice 'ALL DOOR-REMOVAL UPGRADE TESTS PASSED';
end \$\$;
SQL
