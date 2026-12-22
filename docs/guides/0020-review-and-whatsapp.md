# 0020: Review step and WhatsApp button

**What it does.** Every request form now shows the customer's answers to check before the final submit. A WhatsApp help button appears on every customer page. No database change.

**Steps.** `git apply 0020-review-and-whatsapp.patch`, add `NEXT_PUBLIC_WHATSAPP_NUMBER=234...` to `.env.local`, then `rm -rf .next`, `npm run check`, `npm run dev`.

**Tests.** Fill a form and press "Review request"; check the list; change an answer (the list closes); confirm and submit. Press the WhatsApp button on the home page and on a request page (the reference is pre-filled).

**If something fails.** Send the exact error text or a screenshot.
