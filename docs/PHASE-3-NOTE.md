# Phase 3 note: template engine with the CV service

> How to apply the patches, run the database files, get keys and test: see `docs/START-HERE.md`.

Phase 3 is delivered as patches applied in order (see `docs/CHANGELOG.md`). Each is checked on a fresh copy of the repository before it is sent.

## Patch plan

| Patch | Content | State |
| --- | --- | --- |
| 0005 | Migration log, `.gitignore` fix, encryption of sensitive answers, email provider interface, amendments A8 to A10 | Delivered |
| 0006 | Service engine (form definitions, answer validation, price calculator, translation helpers), CV service definition with the four formats, seed migration, public-price fix (A11) | Delivered |
| 0007 | Request backend: the atomic `create_service_request` database function, and the server logic that validates, prices, encrypts and submits a request | Delivered |
| 0008 | Customer screens: services directory, service page, request form, drafts kept in the browser until sign-in, acknowledgements, payment instructions, requests on the account page, `START-HERE.md` | Delivered |
| 0009 | Payments and staff access: the "I have paid" step, staff sign-in with authenticator codes, the minimal staff console, payment confirmation, reconciliation | Delivered |
| 0010 | Uploads, the operator's work, delivery by email, changes, confirmation, staff deletion tasks, the workflow format and the CV workflow | Delivered |
| 0011, 0011a | Underpayment settlement (top-up or refund); staff session limits and the staff proof | Delivered |
| 0012 | Scheduled jobs: expiry, purge, reminder emails, orphan clean-up, run log, health signal (amendment A24) | Delivered |

## Patch 0005: how to apply

1. From the project folder: `git apply 0005-phase3-foundations.patch`.
2. Run `npm run check`. Expect 39 unit tests to pass.
3. Open `supabase/migrations/20261130000100_migration_log.sql`, paste it into the Supabase SQL editor and run it once. It is safe to run twice.
4. Nothing reads the new encryption or email settings yet, so no new secrets are needed for the running site. Make the encryption key when a later patch first needs it (`docs/KEYS.md`).

## Checked in the build environment

Type-check, lint, 39 unit tests, the four database test files against a throwaway Postgres, and five deliberate breakages that the tests caught.

## Not yet verified, only the live system can show it

- The Postgres `bytea` round trip through the Supabase data API (written as hex with a leading backslash-x, which is how the API presents it).
- A real send through Resend. It needs a verified sending domain first; the sender address in `.env.example` is an assumption.
- The Workers CPU limit when encrypting. Web Crypto runs natively, so the cost should be small.

## Patch 0006: how to apply

1. Apply patch 0005 first. Then, from the project folder: `git apply 0006-phase3-service-engine.patch` and `npm run check`. Expect 75 unit tests to pass.
2. In the Supabase SQL editor run these two files, one at a time, in this order: `supabase/migrations/20261130000150_public_prices_live_services_only.sql`, then `supabase/migrations/20261130000200_seed_cv_service.sql`. Both are safe to run twice.
3. Check the Table Editor: `services` has one row (`cv-writing`, status draft), `service_versions` one draft, `service_translations` one English row that is not complete, and `prices` four rows whose reason says TEST PLACEHOLDER.

The form screens are not in this patch. The re-scope moves them to 0007, where they are built together with the request journey that uses them.

## Before the CV service can go live

- Put real prices in the price history (append new rows; do not edit the placeholders).
- Have a second person review the English text, then mark it complete with that person as reviewer. The notice and scope statement in `config/services/cv.v1.json` are drafts for the adviser to review.
- Publishing needs an approver and a different publisher, so a second staff record must exist.
- The turnaround statement says "two working days after we confirm your payment". The start of the clock is my assumption; change the wording if you mean something else.
- The academic price line and the four placeholder amounts are guesses to be replaced. The academic line can be removed from the definition if you prefer one price for all formats.

## Patch 0007: how to apply

1. Apply patches 0005 and 0006 first. Then run `git apply 0007-phase3-request-backend.patch` and `npm run check`. Expect 89 unit tests to pass.
2. In the Supabase SQL editor run `supabase/migrations/20261130000300_create_service_request.sql` once. It is safe to run twice. It adds one column to `tickets` and one function.
3. Nothing changes on the live site yet: no screen calls the function until patch 0008.

## Entering the business bank account

Real requests are refused until the `bank_transfer` payment method is active, so a customer can never be sent to a placeholder account. The account details belong in `payment_methods.config` and must be entered by you in the SQL editor or, later, the admin console. Never type account numbers into a chat. Test requests work without it.

## Needed before the first live test

- The encryption key (`docs/KEYS.md`), as a local setting and as a Cloudflare secret.
- A verified sending domain in Resend (patch 0009 sends the emails).
- A customer record linked to your sign-in. The server action in patch 0008 will look it up from the signed-in user.

## Patch 0008 and what is deliberately not in it

Apply it as described in `docs/START-HERE.md`. It adds screens and one server action and needs no new database file.

Not in it, on purpose: uploading files (the form says they are uploaded on the next step), the "I have paid" step and payment confirmation (patch 0009, with the staff console), emailed delivery and reminders (patch 0010), and languages other than English (phase 6). The browser draft that survives sign-in can be tried only on a live service, because visitors cannot open a draft.
