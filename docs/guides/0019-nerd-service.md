# 0019: NERD service, and page corrections

**What it does.** Legal pages say "Last updated", no longer name hosting, database or email providers, and restore the agency fee sentence. Adds NERD as a DRAFT service: ₦10,000 in four lines (₦2,520 + ₦4,750 + ₦2,500 + ₦230), no express, 7 days retention, one revision. Only test accounts can open it.

**Steps.**
1. `git apply 0019-nerd-service.patch`, then `rm -rf .next` and `npm run check`.
2. In the Supabase SQL editor run `20261221000100_seed_nerd_service.sql`, then `20261221000200_nerd_workflow.sql`.
3. `npm run dev`, sign in with a test account, open `/services/nerd-enrolment`.

**Tests.** The total is ₦10,000 in four lines; the form asks for no password; upload a test PDF. Use invented details and no real NIN.

**If something fails.** Send the exact error text.

**Not yet.** Turnaround still counts one working day, not 24 hours. A paid request that cannot be completed has no refund screen. The student's approval step before submission is not built.
