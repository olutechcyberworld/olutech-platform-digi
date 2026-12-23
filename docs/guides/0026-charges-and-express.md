# 0026: Charges and express

**What it does.** In the service editor you can rename, add and remove charges, and offer express with a fee and a time. Customers see the fee beside the question; staff see EXPRESS on the request.

**Steps.** `git apply 0026-charges-and-express.patch` (after 0025), run `20261225000100_admin_charges.sql` in the Supabase SQL editor, then `rm -rf .next`, `npm run check`, `npm run dev`.

**Tests.** Copy NERD to "Test service", rename the service charge, remove the other fees, add express (fee 1000, 2 hours). Leave it as a draft: open /services/test-service with a test customer account, request it and choose express; check the total, the payment page and the staff view. Do not offer express on NERD.

**If something fails.** Send the exact error text or a screenshot.

**Not yet.** Express requests are not sorted to the top of the staff queue. The express fee must be re-typed each time charges are saved.
