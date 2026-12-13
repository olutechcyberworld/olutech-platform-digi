# Parts 1 to 4f: the original set-up and test guide (completed)

*These parts were part of `START-HERE.md` until patch 0013. You have already done them and passed the tests, so there is no need to read them again. They are kept here for reference only, and they are not updated any more. Each new patch has its own guide in `docs/guides/` instead.*

## Part 1. Apply the patches

Patches 0005 to 0011a are already in your repository. One more follows. Save it in the project folder and apply it:

```
git apply 0012-scheduled-jobs.patch
```

Before you start, run `git status` and make sure your working copy is clean. If you ever rebuild from an older commit, the order of all patches is in `docs/CHANGELOG.md`.

If a patch is refused, stop and send me the message. Do not force it.

Then run `npm install` and `npm run check`. Expect it to end without errors and report 395 passing tests.

Commit the result (`git add -A`, then `git commit`). Before you commit, run `git status` and confirm that no file whose name starts with `.env` is listed. The `supabase/ops` folder stays on your computer on purpose.

## Part 2. Run the database files in the SQL editor

You apply every database change by hand in the Supabase SQL editor (decision A9). Run each file you have not run yet, in this order. Open the SQL editor, choose New query, paste the whole file, press Run, and wait for "Success".

1. `supabase/migrations/20261205000100_payments_and_staff_access.sql` (patch 0009, skip it if you ran it already)
2. `supabase/migrations/20261206000100_workflow_documents_delivery.sql` (patch 0010)
3. `supabase/migrations/20261206000200_cv_workflow.sql` (patch 0010)
4. `supabase/migrations/20261207000100_underpayment_settlement.sql` (patch 0011)
5. `supabase/migrations/20261208000100_staff_session_limits.sql` (patch 0011a)
6. `supabase/migrations/20261210000100_scheduled_jobs.sql` (patch 0012)

Each file is safe to run twice, so if you are unsure whether one ran, run it again.

Right after file 5 (if you have not done it already), do step 3f in Part 3 at once (the staff proof key). Until the key is in place, nobody can use the staff area, including you.

Check 1: run `select filename from public.applied_migrations order by filename;`. It should list sixteen files, ending with `20261207000100_underpayment_settlement.sql`, `20261208000100_staff_session_limits.sql` and `20261210000100_scheduled_jobs.sql`.

Check 2: run `select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('register_upload','remove_upload','staff_work_queue','staff_ticket_detail','register_deliverable','remove_deliverable','authorize_file_download','begin_delivery','finish_delivery','request_revision','confirm_delivery','staff_deletion_tasks','attest_deletion','revisions_allowed','require_operator') order by 1;`. It should return fifteen names.

Check 3: run `select id, public, file_size_limit from storage.buckets where id = 'ticket-files';`. It should return one row with `public` false and a file size limit of 20971520. If it returns nothing, the storage part of the file did not run: tell me, and send the exact error.

Check 4: run `select jsonb_array_length(workflow -> 'stages') from public.service_versions sv join public.services s on s.id = sv.service_id where s.slug = 'cv-writing';`. It should return 5.

Check 6 (patch 0011a): run `select key, value from public.app_settings where key in ('staff_idle_minutes','staff_session_hours') order by key;`. It should return `staff_idle_minutes` 10 and `staff_session_hours` 4. Then run `select count(*) from public.staff_sessions;`, which should return 0, because nobody has signed in since. Then run `select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('start_staff_session','touch_staff_session','end_staff_session','staff_session_live','staff_session_limits','staff_proof_ok','current_session_id') order by 1;`. It should return seven names. After step 3f, run `select name, length(value) as key_length from public.server_secrets;`. It should return one row, `staff_proof_key`, with a length of 43. Never select the value itself. After this check every staff member is signed out of the staff area once, which is expected.

Check 5 (patch 0011): run `select key, value from public.app_settings where key in ('underpaid_settle_days','refund_purge_hours') order by key;`. It should return `refund_purge_hours` 24 and `underpaid_settle_days` 3. Then run `select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('confirm_topup','request_refund','withdraw_refund_request','staff_refund_queue','refund_for_payout','read_refund_details','record_refund_paid','require_finance_admin') order by 1;`. It should return eight names. Last, run `select count(*) from public.payment_topups;`, which should return 0.

Check 7 (patch 0012): run `select key, value from public.app_settings where key in ('unpaid_purge_hours','hold_max_days') order by key;`. It should return `hold_max_days` 14 and `unpaid_purge_hours` 24. Then run `select proname from pg_proc where pronamespace = 'public'::regnamespace and proname in ('job_expire_unpaid','job_expire_underpaid','job_expire_waiting','job_due_for_purge','job_purge_tickets','job_claim_reminders','job_record_reminders','job_orphan_files','job_status','record_job_run') order by 1;`. It should return ten names. Last, run `select count(*) from public.job_runs;`, which should return 0 until you run a job in Part 4f. If the Supabase security advisor now lists `job_runs`, it should say that row-level security is on with no policy, which is intended: only the server layer reads it.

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

### 3f. The staff proof key (do this right after running the patch 0011a database file)

Staff requests carry a proof that only your server can make, so that a sign-in token copied from a browser cannot call staff functions directly. The proof needs one secret key, kept in two places that must hold exactly the same value. Full notes are in `docs/KEYS.md`.

1. In the project folder run `node scripts/generate-staff-proof-key.mjs`. It prints a line such as `STAFF_PROOF_KEY=...` and the SQL to run. Save a copy of the key in your password manager.
2. Put that line in `.env.local`, then stop and restart `npm run dev`.
3. In the Supabase SQL editor run the SQL the script printed, with your key in place of the words KEY HERE. Do not paste the key anywhere else, and never into chat.
4. Run Check 6 again for the key length, then sign in to the staff area. If you are sent back to the sign-in straight after entering a correct code, read the terminal: it says whether the key is missing or different.

When you deploy, the same key is set as a hosting secret (Part 5 will list it).

### 3g. The jobs secret (do this before Part 4f)

The scheduled jobs run through an address on your own site, and a secret decides who may start them. Full notes are in `docs/KEYS.md`.

1. In the project folder run `node scripts/generate-jobs-secret.mjs`. It prints a line `JOBS_SECRET=...`. Save a copy in your password manager.
2. Put that line in `.env.local` (the file ships with a blank `JOBS_SECRET=` line, so replace that line instead of adding a second one), then stop and restart `npm run dev`.
3. Leave `JOBS_MAX_SUBREQUESTS=` blank.

When you deploy, generate a different secret for the live site (Part 5 says where it goes).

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
10. Test reopening. The hourly job now expires requests by the clock (you test it in Part 4f). To test reopening without waiting, create the same state by hand for one test request that has not been paid. In the SQL editor run both lines, with your own references from the Payments page:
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

## Part 4d. Test an underpayment: top-up and refund

Use the same two windows: your customer test account in your normal window and your admin staff account in the private window. You need three fresh test requests that you have submitted but not yet paid. Use the same steps as Part 4b to claim a payment and record a credit. This time every credit you record is smaller than the amount due. Write down the amounts so you can check the totals.

1. Request A. In the customer window press I have paid with the full amount. In the staff window open Payments, record a bank credit of about 60 percent of the amount due (for example BNK-TEST-A1), choose it under the request and press Confirm payment. The banner should say underpaid.
2. Reload the customer page for request A. It should say Your payment was less than the amount due, show what we received, the amount due and the difference, and give a date three days ahead to choose. Below it you should see Pay the difference, a box to tell us you have paid, and Ask for a refund instead. The ticket must still be `awaiting_payment`.
3. In the SQL editor run `select reference, status, amount_received_minor, settle_by from public.payments where status = 'underpaid';`. The settle_by of request A should be about three days from now.
4. In the customer window under Pay the difference, enter a name, leave the amount (it is filled in with the difference), set a time a few minutes ago and press I have paid the difference. The page should say We are checking your top-up, with your details underneath and a way to correct them.
5. In the staff window reload Payments. Request A is under Underpaid with Received so far, Still to pay, the settle-by date, and Customer says they paid the difference. Record a bank credit for the difference (BNK-TEST-A2), choose it under Confirm a top-up against its own bank credit and press Confirm top-up. The banner should say the payment is confirmed. In the customer window the request should now say Payment confirmed, and the ticket should be `in_progress` at stage `paid`.
6. Try to use the same credit twice. Start request B, make it underpaid as in step 1, then try to confirm its top-up with the credit BNK-TEST-A2. It should not be offered, because it is already used.
7. Part top-up. For request B record a credit of only a quarter of the difference and confirm it as a top-up. The banner should say the top-up is confirmed but the payment is still short. The customer page should show the larger amount received and a smaller difference.
8. Open Reconciliation for today. Under Top-ups you should see the top-ups for A and B with their credits, and none of those credits should appear under Bank credits that match no payment.
9. Refund. Make request C underpaid as in step 1. In the customer window press nothing under Pay the difference. Under Ask for a refund instead enter Bank: Test Bank, Account number: 0123456789 (use fake numbers only), Account name: Test Person, and press Ask for a refund. The page should change to Your refund is being arranged and offer Withdraw the refund request. The top-up boxes should be gone.
10. In the SQL editor run `select status, amount_minor, length(details_ciphertext) as sealed_length, position('0123456789'::bytea in details_ciphertext) as found_plain from public.refunds;`. The request should show `requested`, a sealed length above zero, and `found_plain` 0. The account number must not appear in plain form anywhere in the database.
11. Check that the audit log does not hold the account: `select action, detail from public.audit_log where action = 'request refund' order by id desc limit 1;`. The detail should hold only an amount and a currency.
12. In the customer window press Withdraw the refund request. The page should show the top-up and refund choices again. Run the query from step 10 again: the row should now show `withdrawn` and a null sealed length. Then ask for the refund again with the same fake details.
13. In the staff window reload Payments. The admin should see Refunds to pay with request C and the amount, but no account. Press Show the account to pay. The bank, number and name should appear with a note that the view was logged. If you have a second staff account that is only an operator, sign in as it and confirm that the section is absent and that request C says an admin pays the refund.
14. Run `select occurred_at, actor_type, action, detail from public.audit_log where action = 'refund_details_read' order by id desc limit 3;`. You should see your view with the reason Paying a refund.
15. Enter TRF-TEST-1 as the bank reference and press Record refund as paid. The banner should say the refund is recorded. In the customer window the request should say Your refund has been paid.
16. Run `select status, bank_reference, details_ciphertext is null as wiped from public.refunds;` and `select status, close_reason, purge_due_at from public.tickets where status = 'closed' order by updated_at desc limit 1;`. The refund should be `paid` with the reference and `wiped` true, and the ticket should be closed as cancelled with a purge date about 24 hours ahead.
17. Open Reconciliation. Under Refunds paid you should see the refund with TRF-TEST-1 and your name.
18. Safeguards. As the customer, open http://localhost:3000/staff/payments: you should be sent to the staff sign-in. As an operator who is not an admin, the Refunds to pay section is absent.

If a step fails, send me the exact words of the error, which step you were on, and the text printed in the terminal.

Nothing yet closes an underpayment that nobody settles. That is the first job in patch 0012, which uses the settle-by date you saw in step 3.

## Part 4e. Test the staff session limits

You need your admin staff account and the SQL editor. Use a private window for the staff side, as before, and make sure step 3f (the staff proof key) is done. Do each step in order, and run the restore step at the end so the real limits are back.

1. Restart the app (`npm run dev`). In the private window where you were signed in as admin before the patch, open http://localhost:3000/staff. You should land on the staff sign-in page with a message that the session had ended. This happens once, because sessions that started before the patch have no session row.
2. Sign in again with Google and enter the authenticator code. You should reach the staff area. In the SQL editor run `select staff_id, started_at, last_seen_at from public.staff_sessions;`. There should be exactly one row. Run `select action, occurred_at from public.audit_log where action = 'staff session started' order by id desc limit 1;`. It should show your sign-in just now.
3. Make the test quick. Run `update public.app_settings set value = '2'::jsonb where key = 'staff_idle_minutes';` (2 minutes is the shortest allowed). The popup then appears after one minute of inactivity and the sign-out comes after one and a half minutes.
4. Keep working. Click around the staff pages for a few minutes, with gaps of under a minute. You should never see the popup, and run `select last_seen_at from public.staff_sessions;` a few times: it moves forward as you work.
5. The question. Stop touching the page for one minute. A box should appear in the middle of the screen saying Are you still there? with a countdown from about 0:30 and two buttons. Moving the mouse must not dismiss it. Press I am still here. The box should go, and `last_seen_at` should move forward.
6. No answer. Wait for the box again and do nothing. When the countdown reaches zero the page should take you to the staff sign-in with a message that you were signed out because the staff area was inactive. Run `select count(*) from public.staff_sessions;`. It should return 0. Open http://localhost:3000/staff: you should be sent to the sign-in, and signing in again should ask for Google and the authenticator code.
7. The case you found. Sign in again. Close the browser tab without signing out and wait three minutes. Open a new tab and go to http://localhost:3000/staff. Before the patch this let you straight in. Now you should be sent to the sign-in page with the inactivity message, and no staff page should have opened. This is also what a copied token would meet.
8. Manual sign-out. Sign in again, press Sign out, then run `select count(*) from public.staff_sessions;`. It should return 0 straight away.
9. The total limit. Sign in again. Run `update public.app_settings set value = '1'::jsonb where key = 'staff_session_hours';` and then `update public.staff_sessions set started_at = now() - interval '61 minutes';`. Click any staff link. You should be sent to the sign-in with a message that staff sign-ins have a time limit, even though you were active.
10. A wrong code. Sign in with Google, then enter a wrong code. It should be refused, and `select count(*) from public.staff_sessions;` should still return 0. Then enter the right code and reach the staff area.
11. Two tabs. Open the staff area in two tabs. Work only in the first for a minute and a half. The second tab should not show the question or sign you out, because activity in any staff tab counts.
12. The code check in place. Sign in again. Run `update public.app_settings set value = '1'::jsonb where key = 'staff_session_hours';` and then `update public.staff_sessions set started_at = now() - interval '56 minutes';`. Click around the page for about 15 seconds, because the page learns its new time limit when it reports activity. A box should then appear over the page asking for an authenticator code, with a countdown of a few minutes. Type half a form field on the page underneath first, if you like, to see that it stays. Enter a wrong code: it should say the code was not accepted and stay. Enter the right code: the box should go, the page underneath should be exactly as you left it, and `select started_at from public.staff_sessions;` should show a time just now. Then do it again and ignore the box until the countdown ends: you should be signed out with the time-limit message.
14. One live session per person. Sign in as admin in the private window. In a different browser (or a second private window opened separately), sign in as the same admin, with the code. Go back to the first window and click any staff link. It should send you to the sign-in with a message that the session had ended. `select count(*) from public.staff_sessions;` should return 1.
15. A wrong or missing proof key. In `.env.local` change the last character of `STAFF_PROOF_KEY`, restart the app, and sign in again with the code. You should be sent back to the sign-in, and the terminal should say that a staff request was refused because its proof was not accepted. Then set the key back, restart, and sign in: it should work again. This is the protection against someone who copies a sign-in token and calls the database directly: without the key, the staff functions refuse.
16. Customers. In your normal window, open your customer account page. It should still work as before, with no popup and no new limit.
17. Restore the real limits: `update public.app_settings set value = '10'::jsonb where key = 'staff_idle_minutes';` and `update public.app_settings set value = '4'::jsonb where key = 'staff_session_hours';`.

Also confirm in the Supabase dashboard, under Authentication, that detection of reused refresh tokens is switched on (the wording may differ; look for refresh token rotation or reuse detection). I cannot see this setting from here. If it is off, switch it on and tell me.

If a step fails, send me the exact words on the screen, the step number, and the text printed in the terminal. If you are shown the staff sign-in again straight after entering a correct code, read the terminal first: it says whether the proof key is missing or different. If it says neither, tell me at once and include the terminal text, because that would mean the session could not be started.

## Part 4f. Test the scheduled jobs on your computer

This tests the logic of every job against your real Supabase project, using test requests only. The Cloudflare schedule itself can be tested only after deployment (Part 5). You need step 3g done, `npm run dev` running in one terminal, and a second terminal in the project folder for the commands below. Every request you use must be a test request (your test account from Part 4, step 3). In `EMAIL_PROVIDER=log` mode and for every test request, reminder emails are printed in the terminal where `npm run dev` runs and nothing is sent anywhere.

The command `node scripts/run-job.mjs hourly` makes the same request that the Cloudflare schedule will make and prints the answer. It never prints the secret.

1. The empty run. Run `node scripts/run-job.mjs hourly`. It should print `HTTP 200`, `"ok": true`, and counts of zero or no counts. Then run `select job, ok, summary from public.job_runs order by id desc limit 3;`. You should see one row for the hourly job with `ok` true.
2. The secret is checked. In the second terminal run the same command with a wrong secret. On macOS or Linux: `JOBS_SECRET=wrong node scripts/run-job.mjs hourly`. On Windows PowerShell: `$env:JOBS_SECRET="wrong"; node scripts/run-job.mjs hourly; Remove-Item Env:JOBS_SECRET`. It should print `HTTP 401` and exit with an error. Also open http://localhost:3000/api/jobs/run in the browser: it should say method not allowed.
3. Unpaid expiry. Make a new test request and leave it unpaid. Find its payment reference on the request page. In the SQL editor run `update public.payments set expires_at = now() - interval '1 minute' where reference = 'PAY-XXXXXXXX';` with your reference. Run the hourly job. In the SQL editor run `select p.status, t.status, t.close_reason, t.purge_due_at from public.payments p join public.tickets t on t.id = p.ticket_id where p.reference = 'PAY-XXXXXXXX';`. Expect the payment `expired`, the ticket `expired`, the reason `unpaid_expiry` and a purge date about 24 hours ahead. Reload the request page as the customer: it should say the payment window ended. As staff, the request appears under Expired and can be reopened (Part 4b, step 10). Reopen it, then check that `purge_due_at` is empty again.
4. A claimed payment never expires on a timer. Make another test request, press I have paid as the customer, then run the same `update ... expires_at` line for it and run the hourly job. The payment should stay `awaiting_confirmation`. In the staff window, Payments should show a note that the payment window has passed but the customer says they have paid.
5. The purge, with files. Take the delivered test request from Part 4c (it has an uploaded file and a delivered file). If it is gone, repeat Part 4c up to delivery. In the Supabase dashboard open Storage, then `ticket-files`, and note that the ticket's files are there. Make it due now: `update public.tickets set purge_due_at = now() - interval '1 minute' where reference = 'DH-XXXXX';` Run the hourly job. Expect `"purged": 1` and a count of due tickets. Check: the files are gone from Storage, `select purged_at, summary from public.tickets where reference = 'DH-XXXXX';` shows a purge time and an empty summary, `select count(*) from public.ticket_answers where ticket_id = (select id from public.tickets where reference = 'DH-XXXXX');` returns 0, and the customer's request page says the files were deleted.
6. The warning and the notice. Use a delivered test request that has not been confirmed. Run `select kind, status, scheduled_for from public.reminders where ticket_id = (select id from public.tickets where reference = 'DH-XXXXX') order by scheduled_for;`. It should list two warnings and a notice, all scheduled. Make the first warning due: `update public.reminders set scheduled_for = now() - interval '1 minute' where kind = 'deletion_warning_1' and ticket_id = (select id from public.tickets where reference = 'DH-XXXXX');` Run the hourly job. The terminal where `npm run dev` runs should print a line for an email with a masked address and the subject `Reminder: we delete your files on ...`, and the reminder should now be `sent` with `attempts` 1. Run the hourly job again: nothing more is sent. To see the rule for a job that was down, use a second delivered test request that has not been confirmed, make both of its warnings due with the same kind of update, and run the job: only the later warning is sent and the earlier one is `skipped`.
7. The after-deletion notice. As the customer, tick I have saved my files on that request. Make it due. A notice is due at the same moment as the purge, so move both: `update public.tickets set purge_due_at = now() - interval '1 minute' where reference = 'DH-XXXXX';` and `update public.reminders set scheduled_for = now() - interval '1 minute' where kind = 'post_deletion_notice' and ticket_id = (select id from public.tickets where reference = 'DH-XXXXX');` Run the hourly job. The same run should purge the ticket and print the notice email (`Your files have been deleted`), and the notice reminder should be `sent`.
8. An unsettled underpayment. Use the steps of Part 4d to make a test request underpaid with no top-up and no refund request. Then `update public.payments set settle_by = now() - interval '1 minute' where reference = 'PAY-XXXXXXXX';` and run the hourly job. The ticket should be `expired` and the payment should still be `underpaid`, with the amount received unchanged. As the customer, the request page should say that the request has closed. As staff, trying to confirm a top-up for it should fail with an error and change nothing. Then repeat with an underpayment that has an open refund request: the job must leave it alone.
9. Orphaned files. In the Supabase dashboard open Storage, then `ticket-files`, and upload any small file into a new folder named `tickets/orphan-test` (type the folder path as part of the file's name if the screen asks). Make it look old: `update storage.objects set created_at = now() - interval '2 days' where bucket_id = 'ticket-files' and name like 'tickets/orphan-test/%';` Run `node scripts/run-job.mjs daily`. Expect `"orphansRemoved": 1`, and the file should be gone from the dashboard. A file less than a day old must not be touched, and nor must the files of a real ticket.
10. The health signal. Open http://localhost:3000/api/health?check=jobs. After steps 1 and 9 both jobs have run, so it should say `"jobs": "ok"`. To see it fail, run `delete from public.job_runs;` and reload: it should answer 503 with `"jobs": "never_run"`. (This test needs no repair: the next run writes a new row.)
11. Clean up. Test requests and their files are removed at launch by `supabase/ops/purge_test_data.sql`. Nothing else needs to be restored.

If a step fails, send me the exact words printed by the script, the step number, and the text in the terminal where `npm run dev` runs. The jobs log only the kind of failure, never customer details, so the terminal text is safe to send.
