# 0021: 24-hour turnaround and business notices

**What it does.** The due time is now 24 clock hours after payment is confirmed. Emails go to support@olutechworld.com for a new request, a reported payment, a change request, a delivery confirmation and a refund request. The privacy notice covers WhatsApp. No database change.

**Steps.** `git apply 0021-turnaround-and-notices.patch`, then `rm -rf .next`, `npm run check`, `npm run dev`.

**Tests.** Submit a test request and report a payment. With `EMAIL_PROVIDER=log`, each prints one line in the terminal. With Resend, check the support mailbox.

**If something fails.** Send the exact error text.

**Not yet.** Editing a request after submission; express. The CV draft's scope text still says two working days and will change with its new prices.
