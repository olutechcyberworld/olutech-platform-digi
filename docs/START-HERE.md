# Start here: set up, run and test, in one place

This is the one guide to follow. It says what to do, in order, what each key is, where to get it and where it goes. The older notes (`SETUP.md`, `KEYS.md`, `PHASE-3-NOTE.md`) remain for detail, but you should not need to jump between them. Where they differ from this guide, this guide wins.

Menu names in the Supabase, Google, Resend and Cloudflare dashboards change from time to time. Follow the intent if a label differs.

## Three rules for every key

1. A key goes in only two places: your own `.env.local` file on your computer, and later the Cloudflare secret store. Never in a chat, an email, a screenshot or the repository.
2. Save every key in your password manager first, then use it.
3. If something fails, send me the error text, never the key.

## What you need, and when

| Item | Needed to test patch 0010 now | Needed later |
| --- | --- | --- |
| Supabase URL, publishable key and secret key | Yes (you already have them in `.env.local`) | Cloudflare secret at deployment |
| Encryption key | Yes, generate it in step 4 | Cloudflare secret at deployment |
| Resend account, verified sending domain, API key | No | Before patch 0010 sends real emails |
| Business bank account details | No (tests use a test notice) | Before the first real customer |
| An authenticator app on your phone, and a second browser or private window | Yes, to sign in as staff (Parts 4b and 4c) | Every staff sign-in |
| A small PDF or Word document to use as a finished CV, and a small PDF for the customer upload | Yes (Part 4c) | |
| A second staff member | No | Before the CV service is published |
| Cloudflare deployment and domain | No | After patch 0010 |

## Part 1. Apply the patches

Patches 0005 to 0008 are already in your repository. Three more follow. Save them in the project folder and apply them in this order. If you have already applied the first two, apply only the third.

```
git apply 0008a-fix-service-version-embed.patch
git apply 0009-payments-and-staff-access.patch
git apply 0010-workflow-documents-delivery.patch
```

Before you start, run `git status`. If `src/lib/requests/supabase-db.ts` is listed as modified because of your hand edit for the "Could not load the service version" error, undo it first with `git checkout -- src/lib/requests/supabase-db.ts`, because patch 0008a makes that change for you. If you have already committed your hand edit, do not force anything: tell me, and I will rebuild the patches on top of your commit.

If a patch is refused, stop and send me the message. Do not force it.

Then run `npm install` and `npm run check`. Expect it to end without errors and report 233 passing tests.

Commit the result (`git add -A`, then `git commit`). Before you commit, run `git status` and confirm that no file whose name starts with `.env` is listed. The `supabase/ops` folder stays on your computer on purpose.

## Part 2. Run the database files in the SQL editor

You apply every database change by hand in the Supabase SQL editor (decision A9). Run each file you have not run yet, in this order. Open the SQL editor, choose New query, paste the whole file, press Run, and wait for "Success".

1. `supabase/migrations/20261205000100_payments_and_staff_access.sql` (patch 0009, skip it if you ran it already)
2. `supabase/migrations/20261206000100_workflow_documents_delivery.sql` (patch 0010)
3. `supabase/migrations/20261206000200_cv_workflow.sql` (patch 0010)

Each file is safe to run twice, so if you are unsure whether one ran, run it again.

Check 1: run `select filename from public.applied_migrations order by filename;`. It should list thirteen files, ending with `20261206000100_workflow_documents_delivery.sql` and `20261206000200_cv_workflow.sql`.

Check 2: run `select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('register_upload','remove_upload','staff_work_queue','staff_ticket_detail','register_deliverable','remove_deliverable','authorize_file_download','begin_delivery','finish_delivery','request_revision','confirm_delivery','staff_deletion_tasks','attest_deletion','revisions_allowed','require_operator') order by 1;`. It should return fifteen names.

Check 3: run `select id, public, file_size_limit from storage.buckets where id = 'ticket-files';`. It should return one row with `public` false and a file size limit of 20971520. If it returns nothing, the storage part of the file did not run: tell me, and send the exact error.

Check 4: run `select jsonb_array_length(workflow -> 'stages') from public.service_versions sv join public.services s on s.id = sv.service_id where s.slug = 'cv-writing';`. It should return 5.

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

## Part 4b. Test the payment steps and the staff console

You need two sign-ins at once: your customer test account in your normal browser window, and your admin staff account in a private window (or another browser). Both use Google.

1. In the Supabase dashboard, open Authentication and find the multi-factor settings. Make sure authenticator-app (TOTP) enrolment is switched on. Menu names change, so follow the intent. If the later setup step says it cannot start, this is the first place to look.
2. Check that your admin is registered: run `select email, role, active, auth_user_id from public.staff_users;`. Your admin address should show role admin, active true, and an `auth_user_id` once you have signed in at least once.
3. Run `npm run dev`. In the private window open http://localhost:3000/staff/signin and sign in with the admin Google account. You are sent to the authenticator step. Install an authenticator app on your phone if you do not have one, press Set up authenticator, scan the picture, enter the 6-digit code and press Finish setup. You should land on the Staff page.
4. Sign out and sign in again at /staff/signin. This time you are asked only for a code. Enter it. You should reach the Staff page.
5. In your normal window, as the customer test account, open one of your test requests (Your account, then the request). Under Pay by bank transfer you now see Tell us you have paid. Fill in a name, leave the amount as it is, set a time a few minutes ago, and press I have paid. The page should now say We are checking your payment, with your details underneath and a way to correct them.
6. In the staff window open Payments. Your request is listed under Customer says they have paid. It says there is no unmatched bank credit yet. Scroll down to Record a bank credit, enter the same amount, a time, and a bank reference such as BNK-TEST-1, and press Record credit. You are returned to the list with a banner.
7. Under the request, choose that credit and press Confirm payment. The banner should say the payment is confirmed. In the customer window reload the request page: it should say Payment confirmed. In the Table Editor the ticket should be `in_progress` with stage `paid`, and the payment `paid`.
8. Start a second test request and press I have paid. As staff, record a credit that is smaller than the amount due, and confirm the payment against it. The banner should say underpaid, the customer page should say the payment was less than the amount due, and the ticket should still be `awaiting_payment`.
9. Open Reconciliation. Today's range should list both payments under Confirmed, with the credit behind each. The total at the top counts real payments only, so test payments are listed but not added up.
10. Test reopening. Expiry by the clock is built in patch 0011, so for now simulate it for one test request that has not been paid. In the SQL editor run both lines, with your own references from the Payments page:
    `update public.payments set status = 'expired' where reference = 'PAY-XXXXXXXX';`
    `update public.tickets set status = 'expired', close_reason = 'unpaid_expiry' where reference = 'DH-XXXXX';`
    Reload Payments. The request appears under Expired, can be reopened. Enter a reason and press Reopen payment. It should return to pending, and the audit log should hold the reason.
11. Check the audit log: `select occurred_at, actor_type, action from public.audit_log order by id desc limit 12;`. You should see rows for claim payment, record bank credit, confirm payment and reopen payment.
12. Check that customers cannot get in. In the customer window open http://localhost:3000/staff. You should be sent to the staff sign-in with a message that the account is not registered as staff.

If a step fails, send me the exact words of the error, which step you were on, and, for an error on a staff page, the text printed in the terminal where `npm run dev` is running.

If you lose your phone, there is no recovery screen yet. In the Supabase dashboard, remove the person's authenticator factor from their user record, and they enrol again at /staff/mfa.

## Part 4c. Test uploads, the operator's work, delivery, changes and confirmation

Use the same two windows as in Part 4b: your customer test account in your normal window and your admin staff account in the private window. Start with a test request whose payment you have confirmed in Part 4b, step 7, so that it is `in_progress` at stage `paid`. Keep `EMAIL_PROVIDER=log` in `.env.local` for now: the email is then written in the terminal where `npm run dev` runs, instead of being sent, and the files still travel through the real storage.

1. In the customer window, open the request. You should see Your documents with a Job advert question and an Existing CV question (both optional), and a Passport photo question (required) if you chose to include a photo. You should also see a box called We are preparing your documents, with the date we expect to send them.
2. Upload a small PDF as the Job advert. It should appear in the list with its size and a Remove link.
3. Try to upload a text file that you renamed to end in .pdf. It should be refused with a message that the file does not look like the type its name says. Try a PDF larger than 5 MB. It should be refused as too large.
4. Remove the job advert, then upload it again.
5. In the staff window open Work, then open your request. You should see what the customer told us, a Personal details box, and the job advert under Files from the customer.
6. Press Show details without choosing a reason. It should ask you to choose one. Choose a reason and press Show details. The referees (and any other held-back details) should appear. Press Hide details.
7. Press Download beside the job advert. The file should download.
8. In the SQL editor, run `select occurred_at, action from public.audit_log where action in ('view ticket','sensitive_read','download file') order by id desc limit 10;`. You should see a row for each of the three things you just did.
9. Before you send, open `.env.local` and check that it has these two lines, with your own sender address if you use a different one, then stop and restart `npm run dev` because the settings are read when the server starts: `EMAIL_PROVIDER=log` and `EMAIL_FROM="Olutech Cyberworld DigitalHub <hello@olutechworld.com>"`. Then, under Deliverables to send, add a small PDF or Word file as the finished CV and press Send to customer. The page should say it was sent. In the terminal you should see one line starting `[email:log]`, with the address mostly hidden, the subject, and `attachments=1`. The email body and the files are deliberately not printed. If the page says email is not set up, the message names the setting that is missing or wrong. After patch 0010b a blank `RESEND_API_KEY=` line is fine when you use the log provider, so you do not need to comment it out.
10. In the customer window reload the request. It should say Your documents have been sent, show the address with most letters hidden, show the date your files will be deleted (14 days away), and offer Ask for a change and Have you saved your files.
11. Run `select kind, status, scheduled_for from public.reminders where ticket_id = (select id from public.tickets where reference = 'DH-XXXXX');` with your reference. It should show three rows. Also run `select status, due_at from public.deletion_tasks where ticket_id = (select id from public.tickets where reference = 'DH-XXXXX');`. It should show one open task.
12. In the customer window ask for a change: describe it in a sentence and press Send change request. The page should say we are making the change. In the staff window the request shows a box with the customer's note. Remove the old deliverable, add a new one, and press Send to customer again.
13. In the customer window the request is delivered again, with a new deletion date. Ask for one more change and have it delivered. Then try to ask for a third. It should say you have used all the changes in your price. (Two are included. If your test request bought extra changes you will be allowed more.)
14. Tick the box and press Confirm and delete sooner. The page should say All done, with a deletion date about a day away.
15. In the staff window open Work. Under Working copies to clear you should see your request. Add a note and press Sign off. It should disappear from the list.
16. Finally, test the safeguards. In the customer window, as a customer, open http://localhost:3000/staff/work: you should be sent to the staff sign-in. In the staff window, as an operator, try to open a request assigned to a different operator if you have one. It should be refused.

If a step fails, send me the exact words of the error, which step you were on, and the text printed in the terminal.

Sending real email needs Resend: its sending domain must be verified before it will send to anyone except the account owner. Leave that until Part 5, when you set up deployment.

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
