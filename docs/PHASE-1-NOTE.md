# Phase 1 note: foundation

Written 22 November 2026. Specification: Consolidated Design Specification v1.0 (21 November 2026).

## What was built
- Next.js 16 application (TypeScript, Tailwind, App Router) with a public landing page, sign-in page, empty customer area at `/account`, and draft Terms and Privacy placeholders.
- Sign-in with Google (primary). The emailed sign-in link is built behind a switch that stays off until a domain and email provider exist.
- Three-tier key handling: the browser holds only the public URL and publishable key; `src/lib/env/server.ts` and `src/lib/supabase/admin.ts` are marked `server-only`, so importing them from browser code fails the build. The secret key is not used by any page yet.
- `src/proxy.ts` refreshes the session and sends visitors away from `/account` to sign-in. The `next` parameter is restricted to paths inside the site.
- Migration `supabase/migrations/20261122000100_foundation.sql`: `customers` and `customer_identities` (Section 9), a trigger that creates the profile and identity at first sign-in, baseline row-level security, column-level limits so customers cannot edit verification, claimed or test flags, and a `health_ping` function.
- `/api/health` for the uptime monitor (Section 13).
- `supabase/ops/purge_test_data.sql`: flag, preview and guarded purge of test accounts.
- English-only message catalogue with the structure for Yoruba, Hausa and Pidgin (phase 6).

## How to run
Follow `docs/SETUP.md` once. After that: `npm run dev`. Checks: `npm run check`, `npm run build`, `npm run test:sql`, and `SUPABASE_SECRET_KEY=... npm run check:leak` after a build.

## Verified in the build environment
Type-check, lint and 13 unit tests pass. The production build succeeds. The running server was exercised: `/` returns 200, `/account` redirects a visitor to sign-in, the email-link routes return 404 while the switch is off, `/auth/callback` without a code redirects to an error state, and `/api/health` reports an error when the database is unreachable. Eight database access tests pass on a plain local Postgres with Supabase stand-ins, and one deliberate weakening of a grant made them fail as intended. A test secret value is absent from the build output.

## Not verified (needs your accounts)
- A real Google sign-in reaching the empty customer area. This is the phase's done-when test and only you can run it.
- The migration on the real Supabase project. The trigger on `auth.users` and `auth.uid()` were tested against stand-ins, not the real service.
- Signed-in behaviour of the proxy with real session cookies, and sign-out.
- The `npx supabase init / link / db push` commands, and the emailed sign-in link.
- Known limit: the identity trigger fires at first sign-in only. Linking a second sign-in method to an existing person is handled in a later phase.

## Decisions taken in this phase
- Name: Olutech Cyberworld DigitalHub.
- One cloud Supabase project from the start, treated as production, EU region, with test data purged before launch (rules in `docs/SETUP.md`, section 7). This changes the specification's phase 1 text, which called for a separate development project.
- Google is the only sign-in until a domain exists. Phone numbers are collected unverified.
- Delivery: zip first, git patches afterwards.

## Next: phase 2
Migrations for every table in Section 9, per-role security rules, seed data, and automated tests that prove one customer cannot read another's records.
