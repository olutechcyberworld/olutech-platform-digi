# 0024: Services page: prices and publishing

**What it does.** Admins get `/staff/services`: every service, its prices, a preview of its form and a Publish button. One admin may publish.

**Steps.** `git apply 0024-services-and-publishing.patch`, run `20261223000100_admin_publish.sql` in the Supabase SQL editor, then `rm -rf .next`, `npm run check`, `npm run dev`.

**Before you publish.** Publishing is real: it changes the live database your customers will use. Enter your bank account first, or real requests are refused. A published version cannot be edited yet; a new version needs the form editor.

**Tests.** Change the NERD service charge and change it back. Preview NERD. Sign in as an operator and check that the page is not found. Publish only when you mean to.

**If something fails.** Send the exact error text.

**Not yet.** Creating services, editing forms, express.
