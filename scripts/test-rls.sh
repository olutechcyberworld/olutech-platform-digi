#!/usr/bin/env bash
# Runs the access-control tests (every tests/sql/1*, 2*, ... file) against a THROWAWAY local Postgres database.
# Usage: TEST_DATABASE_URL=postgres://user:pass@localhost:5432/dh_test ./scripts/test-rls.sh
# The database must be empty. Create one first, for example: createdb dh_test
set -euo pipefail

: "${TEST_DATABASE_URL:?Set TEST_DATABASE_URL to an empty, throwaway Postgres database.}"
case "$TEST_DATABASE_URL" in
  *supabase.co*|*supabase.com*) echo "Refusing to run against a Supabase-hosted database." >&2; exit 1 ;;
esac

cd "$(dirname "$0")/.."
run() { psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@"; }

run -f tests/sql/00_supabase_stubs.sql
for f in supabase/migrations/*.sql; do run -f "$f"; done
for f in tests/sql/[1-9]*.sql; do run -f "$f"; done
