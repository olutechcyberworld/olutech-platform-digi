# 0022: Fix NERD submission

**What it does.** The NERD draft from 0019 lacked the deletion notice the server requires, so submitting a NERD request failed. This adds it.

**Steps.** `git apply 0022-nerd-notice-fix.patch`, run `20261221000300_nerd_deletion_notice.sql` in the Supabase SQL editor, then `rm -rf .next` and `npm run check`.

**Test.** As a test customer, submit a NERD request. It should reach the payment page.

**If something fails.** Send the exact error text.
