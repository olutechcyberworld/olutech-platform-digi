# Amendments to the Consolidated Design Specification v1.0

Decisions taken after 21 November 2026. Where this file and the specification differ, this file wins. Each item was agreed with the owner.

**A1. Prices (agreed 25 November 2026).** Price amounts are not fixed in service versions. A version keeps only the pricing rule structure (fixed, per-unit, add-on, conditional) and refers to price keys. Amounts live in `prices`, an append-only history that only admins can add to, with every change audit-logged. A change is a new row. Each ticket freezes its quote in `price_lines`, so a later price edit never alters work in progress. The public sees `current_prices`: the old price is shown struck through only while a promotion with a label and an end date is active, and the old price is the genuine standard price. This amends Section 8 (published versions stay immutable, but their prices no longer sit inside them).

**A2. Staff.** Staff accounts are created and managed by an admin and are separate from customer accounts: a staff email never receives a customer profile. Roles are admin, operator and reviewer. The database, not only the interface, requires two-step verification (assurance level aal2) before any staff member sees any data except their own staff record. At least one active admin must always remain. The first admin is registered with `supabase/ops/add_staff.sql`.

**A3. Sensitive answers.** Sensitive fields are encrypted by the server layer before they reach the database, using authenticated encryption bound to the ticket and field, with the key held as a hosting secret and a key identifier stored on each row. The database holds only ciphertext. Ciphertext is unreadable through the data API for every role. The server layer reads it through `read_sensitive_answers`, which requires a reason and writes an audit row first. Validation happens before encryption. Encryption protects confidentiality and detects tampering; it is not the defence against injection or corruption, which are handled by validation, parameterised access, constraints and row-level security.

**A4. Email.** The trial runs on a free email tier (Resend) behind a provider interface, so nothing recurring is paid in the first two to three months. The review at the end of month three decides whether to move to Cloudflare Email Sending and the paid Workers plan. The emailed sign-in link stays off at launch.

**A5. Purge detail.** `purge_ticket` removes answers, the timeline, secure links and reminders, clears file locations and names (keeping the fingerprint), and clears payment sender names. It leaves reference, service, quoted price, payment status and amounts, dates, file fingerprint and delivery status, plus one event that records the purge. The ticket keeps its link to the customer's account so the customer can see that their files were deleted. The adviser should confirm that link is acceptable (see `docs/ADVISER-BRIEF.md`).

**A6. Adjustable settings.** Unpaid expiry (72 hours), default grace period (7 days), hold limit (14 days), included revisions (2) and reminder timing (3 and 1 days before deletion) are rows in `app_settings`, editable by admins. They are proposals, not locked values.

**A7. Hosting.** Cloudflare Workers through the OpenNext adapter, with Cache Components off (patch 2). Deployment is deferred until the build is finished.
