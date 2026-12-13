# The trial deployment on Cloudflare (not yet current)

*This was Part 5 of `START-HERE.md`. Nothing is deployed yet, and this guide is **not current**: patch 0013 moves some of it (the Resend domain and the sending address are now set up beforehand, in the guide for patch 0013, Step 3), and the staff are now registered from the Team page instead of SQL. It will be rewritten as the deployment patch's own guide, once patch 0013 has been tested. Do not follow it yet.*

## Part 5. The trial deployment on Cloudflare

This is the first time the platform runs outside your computer, so it is a trial. Real customers wait for phase 4 (the admin template manager, which lets a second person approve and publish the CV service) and the items listed at the end of this part. Nothing here is confirmed by me: the build environment cannot reach Cloudflare, so the steps below are written from Cloudflare's documentation and the repository's own build, and each step says what to expect. Tell me the exact error text if a step differs.

### 5a. Before you deploy

1. Make sure `npm run check` passes and Parts 4 to 4f passed on your computer.
2. Create the live keys, and save each in your password manager:
   - `node scripts/generate-encryption-key.mjs` for a fresh live `SENSITIVE_DATA_KEY`. Test answers sealed with your testing key become unreadable once the live key is used, which does not matter because test data is purged before real customers (5e).
   - `node scripts/generate-jobs-secret.mjs` for a fresh live `JOBS_SECRET`.
   - The staff proof key is different: the database holds one copy in `server_secrets`, and your single Supabase project is shared between your computer and the live site, so the live site must use the same `STAFF_PROOF_KEY` as your `.env.local`. Use the value you already have.
3. Resend: create the account, add the domain `olutechworld.com` under Domains, copy the DNS records it shows into Cloudflare DNS for that domain, wait until Resend shows the domain as verified, then create an API key with sending access. Until the domain is verified, Resend refuses to send to anyone but your own address.
4. Create `.env.production.local` in the project folder as `docs/SETUP.md`, section 9, step 2 describes. It holds only the public values that are built into the site.

### 5b. Deploy

1. Run `npx wrangler login` once, then `npm run deploy`. This builds the site and uploads it. It also registers the two schedules written in `wrangler.jsonc`. Expect it to finish with an address ending in `.workers.dev`. If it stops with an error about the size of the worker, send me the message (see the open item on worker size).
2. Store the secrets, one command each. After each command paste the value when asked. Never put them in a file in the repository:
   ```
   npx wrangler secret put SUPABASE_SECRET_KEY
   npx wrangler secret put SENSITIVE_DATA_KEY
   npx wrangler secret put STAFF_PROOF_KEY
   npx wrangler secret put JOBS_SECRET
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put EMAIL_PROVIDER
   npx wrangler secret put EMAIL_FROM
   ```
   For `EMAIL_PROVIDER` the value is `resend`, and for `EMAIL_FROM` it is the same form as in `.env.example`: `Olutech Cyberworld DigitalHub <hello@olutechworld.com>` (the address is an assumption until you confirm it). The two plain settings are stored as secrets only to keep all server settings in one place.
3. Attach the address and set the sign-in addresses exactly as `docs/SETUP.md`, sections 9 (step 6) and 10 describe: the custom domain in Cloudflare, then the Site URL and redirect allow-list in Supabase. Do not publish the Google consent screen yet.

### 5c. Check that it works

1. Open `https://digitalhub.olutechworld.com/api/health` (or the `.workers.dev` address). Expect `{"status":"ok"}`. Sign in as a customer test account and open a service page, then sign in at /staff/signin and reach the staff area. If staff are sent back to the sign-in after a correct code, the proof key differs between the hosting secret and the database.
2. Run a job by hand against the live site. Set the live secret for this terminal only, run the command, and close the terminal. On macOS or Linux: `JOBS_SECRET=THE-LIVE-VALUE node scripts/run-job.mjs hourly https://digitalhub.olutechworld.com`. On Windows PowerShell: `$env:JOBS_SECRET="THE-LIVE-VALUE"; node scripts/run-job.mjs hourly https://digitalhub.olutechworld.com; Remove-Item Env:JOBS_SECRET`. Expect `HTTP 200`. If it says HTTP 503 `not_configured`, the secret did not reach the site: store it again and check the spelling of its name. If Cloudflare shows error 1102, the run exceeded the free plan's CPU limit.
3. Check the schedule itself. In the Cloudflare dashboard open Workers and Pages, then `olutech-digitalhub`, then Settings, then Triggers, and confirm that two cron triggers are listed (`0 * * * *` and `30 2 * * *`). After the next whole hour, run `select job, ok, finished_at, summary from public.job_runs order by id desc limit 5;`. A row written by the scheduler (not by your hand) proves that the scheduled handler works. If nothing appears after the next hour, run `npx wrangler tail` in a terminal to watch the next run, and send me what it prints.
4. After both jobs have run (run the daily one by hand once: `node scripts/run-job.mjs daily ...`), open `/api/health?check=jobs`. Expect `"jobs": "ok"`. Point your uptime monitor at that address: it then tells you if the database is paused or if the schedule has stopped for three hours.
5. A real email. Make a small test request with your own address, take it through Part 4c to delivery, and confirm that the delivery email arrives in your real inbox with its attachment. Reminder emails for test requests are never sent to real addresses; they are checked for real only with a non-test request (the first real customers, or one you make yourself once the bank account is entered).

### 5d. What to watch in the first weeks

- Error 1102 on pages or a failed run with exceeded CPU: move to the $5 plan (your earlier rule: only when evidence appears). After that, set `JOBS_MAX_SUBREQUESTS` to a larger value such as 900 with `npx wrangler secret put JOBS_MAX_SUBREQUESTS`.
- A job run that reports `ok: false`: read `summary` in `job_runs`; it names the step. The terminal or `wrangler tail` shows the kind of failure and the database error code, never customer details.
- The daily email cap of Resend's free plan (100 a day). Each request sends about five emails.

### 5e. Before real customers

1. Phase 4: the admin template manager, so that two different people approve and publish the CV service. Add the second staff member first, and name the reviewers for the English text.
2. Enter the business bank account through the SQL editor (3e).
3. Replace the four placeholder prices with real ones by adding rows to the price history.
4. Remove test accounts and test tickets with `supabase/ops/purge_test_data.sql`.
5. Confirm in writing with Supabase that the free plan permits commercial use, and book the data protection adviser and the accountant with `docs/ADVISER-BRIEF.md`.
6. Review the three reminder emails (`src/lib/jobs/reminder-email.ts`).
7. Set the GitHub repository back to private when the build is finished.
