# Start here: set up, run and test, in one place

This is the one guide to follow. It says what to do, in order, what each key is, where to get it and where it goes. The older notes (`SETUP.md`, `KEYS.md`, `PHASE-3-NOTE.md`) remain for detail, but you should not need to jump between them. Where they differ from this guide, this guide wins.

Menu names in the Supabase, Google, Resend and Cloudflare dashboards change from time to time. Follow the intent if a label differs.

## Three rules for every key

1. A key goes in only two places: your own `.env.local` file on your computer, and later the Cloudflare secret store. Never in a chat, an email, a screenshot or the repository.
2. Save every key in your password manager first, then use it.
3. If something fails, send me the error text, never the key.

## What you need, and when

| Item | Needed to test patch 0008 now | Needed later |
| --- | --- | --- |
| Supabase URL, publishable key and secret key | Yes (you already have them in `.env.local`) | Cloudflare secret at deployment |
| Encryption key | Yes, generate it in step 4 | Cloudflare secret at deployment |
| Resend account, verified sending domain, API key | No | Before patch 0010 sends real emails |
| Business bank account details | No (tests use a test notice) | Before the first real customer |
| A second staff member | No | Before the CV service is published |
| Cloudflare deployment and domain | No | After patch 0010 |

## Part 1. Apply the patches

Do this from the project folder, with the patch files saved in it. Apply them in this order, one at a time:

```
git apply 0005-phase3-foundations.patch
git apply 0006-phase3-service-engine.patch
git apply 0007-phase3-request-backend.patch
git apply 0008-phase3-customer-screens.patch
```

If a patch is refused, stop and send me the message. Do not force it.

Then run `npm install` and `npm run check`. Expect it to end without errors and report 117 passing tests.

Commit the result (`git add -A`, then `git commit`). Before you commit, run `git status` and confirm that no file whose name starts with `.env` is listed. The `supabase/ops` folder stays on your computer on purpose.

## Part 2. Run the database files in the SQL editor

You apply every database change by hand in the Supabase SQL editor (decision A9). The first six migrations are already applied. Four are new. Run them one at a time, in this order. For each one: open the SQL editor, choose New query, paste the whole file, press Run, and wait for "Success".

1. `supabase/migrations/20261130000100_migration_log.sql`
2. `supabase/migrations/20261130000150_public_prices_live_services_only.sql`
3. `supabase/migrations/20261130000200_seed_cv_service.sql`
4. `supabase/migrations/20261130000300_create_service_request.sql`

Every file is safe to run twice, so if you are unsure whether one ran, run it again.

Check: run `select filename from public.applied_migrations order by filename;`. It should list ten files, ending with `20261130000300_create_service_request.sql`. In the Table Editor, `services` should have one row (`cv-writing`, status draft) and `prices` four rows whose reason says TEST PLACEHOLDER.

## Part 3. Get and place the keys

### 3a. Supabase keys (already done)

They are in `.env.local` as `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`. If you ever need them again: Supabase dashboard, your project, Project Settings, API keys.

### 3b. The encryption key (do this now)

This key protects sensitive answers such as a date of birth or referee details. Without it the request form cannot save a request.

1. In the project folder run `node scripts/generate-encryption-key.mjs`.
2. It prints one line that starts `SENSITIVE_DATA_KEY=`. Copy the whole line into your password manager.
3. Paste the same line into `.env.local`, on its own line. Leave `SENSITIVE_DATA_KEY_PREVIOUS=` empty.
4. Use a different key for the live site later (you will repeat step 1 then). Never reuse a testing key for real customers.

If you lose this key, requests still in progress cannot be read and those customers resubmit. Delivered files and payment records are not affected.

### 3c. Email settings for local testing (do this now)

In `.env.local` set `EMAIL_PROVIDER=log` and `EMAIL_FROM="Olutech Cyberworld DigitalHub <hello@olutechworld.com>"`. With `log`, nothing is sent; the program only prints a masked line. Leave `RESEND_API_KEY=` empty for now.

### 3d. Resend, for real emails (later, before patch 0010 is tested)

1. Create an account at resend.com.
2. Add your sending domain `olutechworld.com` (this is my assumption; tell me if you prefer a subdomain such as `mail.olutechworld.com`).
3. Resend shows DNS records to add. Add them in Cloudflare, DNS, for that domain, then wait until Resend shows the domain as verified. Until then Resend refuses to send to anyone but you.
4. Create an API key with sending permission. It starts with `re_`. Save it in your password manager.
5. In `.env.local` set `EMAIL_PROVIDER=resend` and `RESEND_API_KEY=` to that key. Keep `EMAIL_FROM` as an address on the verified domain.

### 3e. Business bank account (later, before the first real customer)

Real requests are refused until this is entered, so no customer is ever told to pay a placeholder. Never type account numbers into a chat. In the Supabase SQL editor, replace the three values in capitals with the real ones and run:

```
update public.payment_methods
set config = jsonb_build_object(
      'account_name', 'ACCOUNT NAME',
      'account_number', '0123456789',
      'bank_name', 'BANK NAME'),
    active = true
where code = 'bank_transfer';
```

The account number must be exactly ten digits. Do not run this while you are only testing, because it switches real requests on.

## Part 4. Run it on your computer and test a request

1. Run `npm run dev` and open http://localhost:3000.
2. Sign in with Google, using your test address. You should reach Your account.
3. Mark your account as a test account. In the SQL editor run, with your own address:
   `update public.customers set is_test = true where email = 'YOUR-ADDRESS';`
   Test accounts can open a service that is not live yet, and their requests are flagged as tests.
4. Open http://localhost:3000/services/cv-writing. You should see a notice that this is test mode, the scope statement and the placeholder prices. (The Services list stays empty on purpose, because the service is not live.)
5. Press Start your request. Choose a format, fill the form, tick both boxes and press Submit request. Try the public sector format: it pre-selects personal details.
6. You land on the request page showing a reference, the amount, a payment reference and a test notice instead of bank details.
7. In the Table Editor check `tickets` (one row, status awaiting_payment, `is_test` true), `ticket_answers` (sensitive answers show a key id and no readable value), `price_lines`, `acknowledgements` and `payments`.
8. Start another request and press Submit twice in quick succession. Only one ticket should appear.
9. Not testable yet: the browser draft that survives sign-in. Visitors cannot open a service that is not live (they see "not found", by design), so this is tried only after the CV service is published (Part 5).

If a step fails, send me the exact words of the error, plus which step you were on.

## Part 5. Later: deploy and go live

After patch 0010 I will add the exact steps for these to this guide. The outline, so nothing surprises you:

1. Generate a fresh live encryption key and store it with `npx wrangler secret put SENSITIVE_DATA_KEY`. Also store `SUPABASE_SECRET_KEY` and `RESEND_API_KEY` the same way.
2. Deploy to Cloudflare as described in `SETUP.md`, sections 9 and 10.
3. Enter the business bank account (3e).
4. Add a second staff member, then have two different people approve and publish the CV service. The English text must first be reviewed and marked complete by a named reviewer.
5. Replace the four placeholder prices with real ones by adding new rows to the price history.
6. Remove test accounts and test tickets with `supabase/ops/purge_test_data.sql` before real customers arrive.
7. Set the GitHub repository back to private when we have finished working in it.

## Where the older notes fit

`SETUP.md` still explains the Supabase project, Google sign-in and Cloudflare in more detail. Ignore its `npx supabase db push` steps (sections 4 and 11): you now run migrations in the SQL editor. `KEYS.md` explains how to rotate the encryption key. `PHASE-3-NOTE.md` lists the patches and what each contains.
