# One-time setup

> **Start with `docs/START-HERE.md`.** It is the single step-by-step guide for applying patches, running the database files, getting keys and testing. Sections 4 and 11 below describe `npx supabase db push`, which is superseded: migrations are now run by hand in the Supabase SQL editor (amendment A9).

You do these steps; they need your accounts. Menu names in the Supabase and Google dashboards change from time to
time, so follow the intent if a label differs slightly.

## 1. Tools on your computer
Node.js 22 or newer (the version used for testing) and npm. Optional: Git, and a local Postgres for `npm run test:sql`.

## 2. Create the Supabase project (one cloud project, see the rules in section 7)
1. Sign in at supabase.com, create an organisation, then a project named `olutech-digitalhub`.
2. Choose a European region. Treat the choice as permanent; moving later means a migration. Data will sit outside Nigeria, which the data protection adviser must review (Section 16).
3. Save the database password in a password manager.
4. In Project Settings, API (or API Keys), copy: the Project URL, the publishable key, and the secret key.

## 3. Configure the app
1. In the repository folder run `npm install`.
2. Copy `.env.example` to `.env.local` and fill in the three values from step 2. Leave `NEXT_PUBLIC_ENABLE_EMAIL_LINK=false`.
3. If the dashboard shows only the older "anon" and "service_role" keys, those can be used in place of the publishable and secret keys. Tell me which you used.

## 4. Apply the database migration
Run these in the repository folder (the CLI is fetched by `npx`):
```
npx supabase init            # answer "n" if asked about editor settings
npx supabase login
npx supabase link --project-ref YOUR-PROJECT-REF
npx supabase db push
```
Your project reference is the part of the Project URL before `.supabase.co`. Never change the schema by hand in the dashboard; every change is a migration file.

## 5. Google sign-in
1. Google Cloud console: create a project, then open the OAuth consent screen (Google Auth Platform). Choose External, set the app name and your support email, and leave it in Testing for now. Add your own Google addresses as test users.
2. Create an OAuth client of type Web application. In Supabase, Authentication, Sign In / Providers, Google, copy the callback URL shown there and paste it as an authorised redirect URI in Google.
3. Copy the Google client ID and secret into the same Supabase Google provider panel and enable it.
4. In Supabase, Authentication, URL Configuration: set Site URL to `http://localhost:3000` and add `http://localhost:3000/**` to the redirect allow-list. When a production address exists, add it here too.
5. Before real customers use it, the consent screen must be published, and Google requires homepage and privacy policy links on a domain you control. Your domain is olutechworld.com; section 10 lists the addresses to enter.

## 6. Run and check
1. `npm run dev`, then open http://localhost:3000.
2. Press Sign in, then Continue with Google, and sign in with a test address. You should land on Your account with the empty state.
3. In Supabase, Table Editor, `customers` should have one row and `customer_identities` one row.
4. Open http://localhost:3000/api/health. It should show `{"status":"ok"}`.
5. Press Sign out. Opening /account should send you back to Sign in.

## 7. Rules while one project serves as both test and live
- Treat the project as production from day one. Its keys and links never change.
- Test accounts are removed before launch with `supabase/ops/purge_test_data.sql`: flag, preview, then purge. The free plan has no automatic backups, so a wrong delete cannot be undone.
- Before launch, check the free plan's commercial-use terms with Supabase in writing.
- Once real customers exist, do not test destructive changes on this project. Use a second project (the free plan allows two active) or a local database for development, and apply only reviewed migrations here.

## 8. Email sign-in link (later)
Needs a domain you own, an SMTP provider with that domain authenticated, custom SMTP set in Supabase, the email template changed so its link reads `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email`, link click-tracking switched off at the provider, then `NEXT_PUBLIC_ENABLE_EMAIL_LINK=true`. Until then Google is the only sign-in.

## 9. Deploy to Cloudflare (Workers)
*Since patch 0012 the exact deployment steps are in `docs/START-HERE.md`, Part 5, which wins over this section. The worker's entry is now `custom-worker.ts`, and the site has two scheduled triggers.*

The assumed address is https://digitalhub.olutechworld.com, a subdomain, so the root olutechworld.com stays free for the parent brand and later services. Change it if you prefer another.
1. In the repository folder run `npm install` (patch 2 adds the Cloudflare tools), then `npx wrangler login`.
2. Create `.env.production.local` (never committed) with the production values: `NEXT_PUBLIC_SITE_URL=https://digitalhub.olutechworld.com`, the same Supabase URL and publishable key as `.env.local`, and `NEXT_PUBLIC_ENABLE_EMAIL_LINK=false`. These values are baked in when the site is built, so changing one needs a new build and deploy. `npm run dev` keeps using `.env.local`.
3. Run `npm run preview` once. It builds the site and runs it locally in the Workers runtime, usually at http://localhost:8787. To sign in there, add `http://localhost:8787/**` to the Supabase redirect allow-list.
4. Run `npm run deploy`. The site appears at an address ending in `.workers.dev`.
5. Store the secret key: `npx wrangler secret put SUPABASE_SECRET_KEY` and paste the value when asked. No page uses it yet.
6. Attach the site address: in the Cloudflare dashboard open Workers and Pages, then `olutech-digitalhub`, then Settings, then Domains and Routes, and add a custom domain `digitalhub.olutechworld.com`. Because the domain's DNS is already on Cloudflare, it should create the record for you. Check that it did.
7. Open `/api/health` on the live address and expect `{"status":"ok"}`. Point the uptime monitor at it.

Plan: start on the Workers Free plan (100,000 requests a day and 10 milliseconds of CPU time per request). If visitors see Cloudflare error 1102 (Worker exceeded resource limits), move to the Workers Paid plan, which has a $5 a month minimum. Static files are free and unlimited. Check the current limits on Cloudflare's pricing page before relying on these figures.

## 10. Production addresses to enter
- Supabase, Authentication, URL Configuration: Site URL `https://digitalhub.olutechworld.com`. Redirect allow-list: `https://digitalhub.olutechworld.com/**`, plus `http://localhost:3000/**` and `http://localhost:8787/**` for local work.
- Google consent screen: authorised domain `olutechworld.com`; home page `https://digitalhub.olutechworld.com`; privacy policy `https://digitalhub.olutechworld.com/privacy`. The privacy page is a draft placeholder. Do not publish the consent screen until the reviewed notice replaces it (phase 7). The authorised redirect URI in the Google client stays the Supabase callback.
- Support address: in Cloudflare, Email Routing, create `support@olutechworld.com` forwarding to your own inbox, and use it as the support email on the Google consent screen.

## 11. Phase 2 database (apply when you are ready to move the real project forward)
1. Apply patch 3 (see `docs/CHANGELOG.md`), then run `npm install`.
2. In the repository folder run `npx supabase db push`. It lists the migrations it will apply and asks for confirmation. Four new migrations add the staff, catalogue, ticket, money, document, communication and governance tables, the access rules, and reference data only (three service categories, an inactive bank-transfer method and the adjustable settings). This is the single project that will become production, and the free plan has no automatic backups, so read the list before confirming.
3. In Supabase, Table Editor, the new tables should show row-level security enabled. The security advisor may warn about four views that run with their owner's rights. That is intentional: they expose only public columns (available services, published versions, published translations, current prices) while the underlying tables stay closed.
4. To register the first admin, edit `supabase/ops/add_staff.sql` with a Google address that is not your customer test account, and run it in the SQL editor. Until the staff sign-in screen and authenticator enrolment arrive (phase 4), that account can sign in but will see no staff data, because the database requires the second step.
5. Optional, on your own computer: `npm run test:sql` runs about 150 access and integrity checks against a throwaway local Postgres (see `scripts/test-rls.sh`).
