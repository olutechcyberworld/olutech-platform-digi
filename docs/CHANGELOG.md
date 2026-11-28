# Changelog and patch order

Apply each patch from the project folder with `git apply <file>` (works with or without a Git repository), in this order.

1. Phase 1 zip, 22 November 2026: foundation (sign-in, customer area, migration, tests).
2. `0001-fix-session-read-prerender-error.patch`: one shared session helper that waits for a real request, which removes a development-mode prerender error on `/account` and `/signin`.
3. `0002-cloudflare-hosting.patch`: Cloudflare Workers hosting through the OpenNext adapter. Turns Cache Components off, adds `open-next.config.ts`, `wrangler.jsonc`, `public/_headers`, the `preview` and `deploy` scripts, and the setup steps in `docs/SETUP.md` sections 9 and 10. The patch does not touch `package-lock.json`: run `npm install` after applying it.
4. `0003-phase2-database.patch`: the full database (Section 9 tables, access rules for customers and staff, price history, purge and sensitive-read functions, reference data), about 150 database tests, and the decision record `docs/SPEC-AMENDMENTS.md`. Apply after patch 2, then run `npx supabase db push` (`docs/SETUP.md`, section 11). No application code changed.
5. `0004-fix-email-confirmation-timing.patch`: fixes customer profiles saved without an email and staff addresses that were not recognised, because Supabase confirms the email just after creating the account. Adds one repair routine that runs on sign-up, on email confirmation and when staff are registered, and repairs existing rows. Apply after patch 3, then run `npx supabase db push`. No application code changed.
