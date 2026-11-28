# Phase 2 note: database

Written 26 November 2026. Specification: v1.0 plus `docs/SPEC-AMENDMENTS.md`.

## What was built
Four migrations (`supabase/migrations/20261126*`): staff and catalogue (including the append-only price history and four public views), tickets, money, documents and delivery, communication and governance, the access rules for every table, and reference data. About 28 tables in total with Phase 1's two.

Security model. Customers read only their own records. Staff need two-step verification, enforced inside the database, and are limited by role: operators see assigned tickets only, reviewers see tickets awaiting review and the catalogue, admins see everything except ciphertext. Nobody can read sensitive ciphertext through the data API. The server layer (service role) reads it through a function that logs the read. Consent rows cannot be written from the browser and have no field for a staff member. Published service versions are immutable and need a different publisher from the approver. Quotes, logs, consents and events are append-only. One purge function handles every way a ticket ends and leaves the minimal business record.

## How to run
See `docs/SETUP.md`, section 11: apply the patch, `npm install`, `npx supabase db push`, optionally register the first admin. `npm run test:sql` runs the tests locally.

## Verified here
All migrations apply cleanly in order on PostgreSQL 16. The earlier 8 baseline tests and 139 new assertions pass. Five deliberate weakenings (second step not required, ciphertext readable, same person approving and publishing, payments visible across customers, purge open to customers) were each caught by a failing test.

## Not verified
- The migrations on the real Supabase project. The tests use a plain Postgres with stand-ins for Supabase's sign-in schema, roles and token claims. In particular the assurance-level claim (`aal`) in real tokens and the behaviour of the four owner-rights views under Supabase's API layer should be checked after `db push`.
- No staff screen exists yet, so staff access has been tested only at database level.
- Nothing in the web application uses the new tables yet.

## Next: phase 3
The template engine with the CV service: form renderer, validators, translation blocks, price calculator reading `current_prices`, the workflow engine and step library, bank-transfer payments, delivery email behind the provider interface, delivery confirmation, scheduled expiry, reminder and purge jobs, and the server-layer encryption for sensitive fields.
