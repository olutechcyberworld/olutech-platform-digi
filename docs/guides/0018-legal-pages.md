# 0018: Privacy notice, terms and Service Schedule

**What it does.** Replaces the two placeholder pages with full text, adds `/service-schedule`, links it in the footer and gives support@olutechworld.com as the contact. No database change.

**Read before deploying.** The text comes from your Service Schedule and the way the system behaves. No legal adviser has reviewed it.

**Steps.** `git apply 0018-legal-pages.patch`, then `rm -rf .next`, `npm run check`, `npm run dev`.

**Tests.** Open `/privacy`, `/terms` and `/service-schedule`; check the footer link; read every sentence and mark anything that is not true of your business.

**If something fails.** Send the exact error text.

**Still to do.** Cafe page wording and the deployment guide. Six-year deletion of business records is promised but has no job yet. Overpayment refunds are manual.
