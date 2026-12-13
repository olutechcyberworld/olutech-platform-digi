# Briefing for the data protection adviser and the accountant

Prepared for the owner to hand over. Facts about what the platform does are stated first; the questions follow.

## What the platform does
Olutech Cyberworld DigitalHub is a web platform for students and working professionals in Nigeria. Customers sign in with Google, request assisted online services (CVs, letters, document preparation and, later, guided registrations such as NERD and NYSC), pay by bank transfer to a business account, and receive finished files by email. Staff prepare the work on designated computers.

Personal data collected: name, email, optionally phone number, uploaded documents and, for registrations, sensitive details such as NIN, date of birth and matriculation or JAMB numbers. Sensitive fields are encrypted before storage and read only by the assigned operator, each read being logged. Portal passwords are never stored. Files and answers are deleted automatically a set time after delivery (default seven days, up to 30), with email warnings. A minimal business record survives: reference, service, price, payment status and amounts, dates, a file fingerprint and delivery status. The customer's account profile and consent records remain. The database and file storage sit in a European region on Supabase; the site runs on Cloudflare's network; email goes through a third-party sending provider.

## Data protection adviser: questions
1. Must the business register with the Nigeria Data Protection Commission as a controller or processor of major importance, and what are the fees and deadlines?
2. Which lawful basis applies to each service? Our view is contract for the requested service and separate, unticked consent only for optional uses such as marketing.
3. Transfers abroad: the database sits in Europe, the site is served from Cloudflare's global network, and email passes through a provider. What notices, contracts or safeguards are needed?
4. Please review the draft wording of the privacy notice, terms, deletion schedule, the no-resend-after-grace-period policy and the statement of what we keep after deletion, including that the deleted request stays linked to the customer's account.
5. Assisted registrations: some portals forbid sharing logins. Is a one-time secret handled only by the assigned operator, shown once and wiped, acceptable? Which services should we not offer?
6. Rights requests (access, correction, erasure) interact with automatic deletion and the retained business record. What process do you advise?
7. Staff working copies on office computers: are our controls enough (folder per ticket by reference, disk encryption, deletion tasks with attestation)?
8. What is the breach notification process and timeline?
9. Some customers may be under 18 (for example school candidates). What changes?
10. The free hosting plan has no automatic backups; the paid plan keeps seven days. What must the notice say about backups?
11. A customer who asks for a refund of an underpayment gives us a bank account number, account name and bank. We encrypt it, show it only to an admin with a recorded reason, and delete it when the refund is paid or the request is purged. Is that adequate for financial account details, and does it change the notice we must show before the form?
12. Scheduled emails. Two days before and one day before deletion, and once after it, we email the customer a short notice with the request reference and the date, and no name or document title. Does sending the after-deletion notice, which confirms that a deletion happened, raise any data protection concern? We keep a row with no personal data (the request, the kind of notice, a date) to send it. The wording is a draft in `src/lib/jobs/reminder-email.ts`.
13. An unpaid or unsettled request is closed and its personal data deleted about a day after it expires (the day lets us reopen it if the customer pays late). Is that a proportionate period, and should the customer be told by email?
14. We log each run of the scheduled jobs (counts only, kept 45 days). Does that need to appear in the notice?

## Accountant: questions
1. Business registration and tax treatment of service income received by bank transfer.
2. How long must payment records be kept? (This sets the retention of the minimal business record.)
3. Is a dedicated business account required for receipts?
4. Treatment of refunds, and of costs billed in US dollars while prices are in naira.
5. Any VAT or small-company thresholds that affect how prices are displayed.
6. A customer may pay less than the amount due and then do nothing. After three days we close the request and delete their personal data, but we keep the amount received and the bank credit (with the sender name the bank shows) as part of the minimal business record. How long may we hold that money, how should we treat it in the accounts, and how should we verify a later claim for it? A customer who asks for a refund gets it to the account they give us.

## Consumer pricing: question for the adviser
The site shows an old price struck through beside a lower offer price, but only during a labelled promotion with an end date, and the old price is the genuine standard price. Do Nigerian consumer-protection rules restrict reference-price comparisons, and what evidence of the standard price should we keep?
