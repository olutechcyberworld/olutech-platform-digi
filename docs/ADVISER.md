# Olutech Cyberworld DigitalHub: briefing for the data protection adviser and the accountant

*Prepared for Temitope (Olutech), the owner, to hand to the advisers. Written after patch 0013 (staff team and doors). This is one self-contained document: an adviser does not need any other file to understand what the platform does with data and money. Where this document and the older notes in `docs/` differ, this document is newer.*

## 1. How to read this document

Each statement says what is built, what is planned, or what has not yet been tested on the live system. The platform is built and tested on the owner's computer against a real Supabase project, and it has **not been deployed**. No real customer has used it. Statements about outside rules (the Nigeria Data Protection Act 2023, the exam and registration bodies, payment and tax rules) were gathered from public pages, some of them secondary summaries, and none has been confirmed by a professional. They are listed in Section 12 as questions, not as settled facts.

Three words are used with a fixed meaning. *Built* means the code exists and automated tests pass. *Tested live* means it has been run on the deployed system, which has not happened yet for anything. *Draft* means the wording or the number is the owner's proposal and nobody qualified has reviewed it.

## 2. What the business does

The platform is one website with two doors behind a single sign-in. The first door is a Digital Cafe: assisted online tasks done for the customer (CVs, letters, document preparation, and later guided registrations such as NERD and NYSC). The second door is Digital Research Desk: guided help with project and report work, where the customer's own work is guided and not written for them. Each door has its own marketing page on its own sub-domain of the business's domain (`cafe.`, `research.`), reached from the master landing page, which is a separate project. No service is open to customers yet: the page of a service that is not open shows a short "not open yet" message. A third door, system design and prototyping (`lab.`), is reserved and not built. Customers sign in in one place, the main site, whichever door they came from.

The first service built is CV writing. Customers are students and working professionals in Nigeria. The operator prepares each document by hand, in Word, on a designated work computer, using the details the customer entered.

## 3. Who can see what: customers and staff

**Customers** sign in with Google. A visitor may browse freely; signing in is needed to start a request. The platform stores no passwords and no card numbers. A customer sees only their own requests.

**Staff** are separate accounts and never receive a customer profile: an address that already has a customer profile cannot be registered as staff. An **admin** registers staff, chooses what each person may do, and can deactivate them. A staff member is either an admin, who can do everything in both doors, or holds one or more assignments, each a role in a door. The roles are *operator* (handles paid requests of that door: checks payments, prepares and sends the work, clears working copies) and *reviewer* (will check the wording and translations of a service before it is published; the screen for this is not built yet, so reviewers currently have nothing to do). An operator sees and works on only the doors they are assigned to; a request with no door yet (an enquiry before a service is chosen) can be handled by any operator. Built and tested, in the database and not only on the screen.

When an admin registers a person, or changes their access, the platform emails that person what they hold, what each part allows, and how to sign in (Section 9). The email contains no password, no secret and no sign-in link.

A staff member signs in with the Google account of the address the admin registered, then enters a code from an authenticator app. The database refuses every staff function without that second step. A staff session ends after 10 minutes without activity (after an "are you still there?" question), or after four hours unless the person re-enters an authenticator code in place. There is one live session per person. Every staff request carries a proof that only the server can make, so a copied sign-in token alone cannot call staff functions. These limits are settings the admin can change within fixed bounds. Built; the proof header is not yet tested through the live hosting.

A person who is deactivated is signed out at once, loses every database right, and their open requests are handed back to the door's other operators and the admins. Removing a door from an operator does the same for that door's requests.

Every staff view of a customer's sensitive details is recorded in an audit log before the data is returned, with the person, the time and a reason chosen from a fixed list. Every staff download of a customer's file is authorised by a database function that records it before returning the path. Registration, access changes, deactivation and welcome emails are also recorded.

## 4. What data is held

| Data | Examples | Where | Who can read it | Protection | Kept for |
| --- | --- | --- | --- | --- | --- |
| Customer profile | Name, email (from Google), optional phone, preferred language, consent records | Supabase database, European region | The customer; staff only through request screens | Row-level security; two-step for staff | While the account exists. The deleted request stays linked to the account so the customer can see it was deleted (question 4) |
| Plain answers | CV content that is not flagged sensitive | Database | The customer; the assigned operator | As above | Until the request is purged |
| Sensitive answers | The CV's personal-details group (date of birth, sex, marital status, nationality, state of origin, local government area, place of birth, religion, number of children), referees, and later NIN and registration numbers | Database, as ciphertext only | The assigned operator, after choosing a reason, each read logged | AES-256-GCM, each value bound to its request and field; the key is a hosting secret; ciphertext is unreadable through the data interface for every role | Until purged |
| Uploaded files | A customer's existing CV or documents | Private storage bucket, random path, no storage policy | Only the server layer; staff through an audited download | Type checked from the file's first bytes (no virus scan) | Until purged |
| Deliverables | The finished document | Same | Same | Same | Until purged |
| Payments | Amount, reference, the sender name the customer gives, the credit seen at the bank | Database | Operators of the door; admins | Function checks; every change audited | Sender name is cleared at purge; the rest is part of the retained business record |
| Refund details | Bank, 10-digit account number, account name, given by a customer who asks for a refund of an underpayment | Database, as ciphertext | Admin only, with a recorded reason | Same encryption; wiped when the refund is paid, withdrawn or purged | See Section 6 |
| Staff records | Name, email, languages, roles and doors, who registered them, sign-in and welcome-email status | Database | Admins; each person sees their own | Row-level security | While employed; deactivation keeps the record for the audit trail |
| Audit log | Who did what and when, with counts and reasons | Database | Admins | Append-only | Not yet decided (question 17) |
| Job log | When each scheduled job ran and the counts it handled; never a name or reference | Database | Admins, through the database | Counts only | 45 days |
| Operational logs | Failure kinds and error codes from the hosting platform | Cloudflare | The owner | Logged by kind only; never a customer's name, address or file name by design | Set by Cloudflare (question 18) |

## 5. Where data goes: third parties

| Party | What it does | What it receives | Location / status |
| --- | --- | --- | --- |
| Supabase | Database, sign-in service, file storage, backups | All of Section 4 except operational logs | European region chosen. The free plan has no automatic backups; the paid plan keeps seven days. The owner has not yet obtained written confirmation that the free plan permits commercial use |
| Cloudflare | Hosting (Workers), DNS and the scheduled jobs. Planned: Email Routing, to forward mail sent to the business address to the owner's own inbox | Web requests and the operational logs; forwarded mail once Email Routing is set up | Global network |
| Resend | Sends the platform's emails: the delivered documents as attachments, deletion reminders, staff welcome emails | The recipient address, subject, body and any attachment | Where Resend processes data is not yet checked (question 3). A verified sending domain is required |
| Google | Customer and staff sign-in | The sign-in event and the address | Standard Google account sign-in |
| The business bank | Receives payments by transfer to a dedicated business account | Not applicable | Customers pay by bank transfer; there is no card handling |
| WhatsApp | Staff talk to customers who message first | Conversation text | Staff must never receive or send identity numbers, dates of birth, codes or documents there; the platform sends a secure single-use link for that. The paid business API is not used |

## 6. How long data lives, and how deletion works

The principle is the shortest period that works, with automatic deletion and a minimal record that survives. All timers below are settings except where stated; the figures are the owner's proposals (draft).

- **After delivery.** Files and answers are deleted a set time after the finished document is emailed. The CV's period is 14 days (proposal; other services may be seven). Two reminder emails go to the customer three days and one day before deletion, and a third after it. The customer can press "I have saved my files", which brings deletion to 24 hours. A customer may ask for changes while the request is delivered (two are included in the price); asking stops the deletion clock, and the next delivery restarts it.
- **Unpaid requests.** A request not paid in 72 hours expires, and its personal data is deleted 24 hours later, the day being kept so that a late payment can be reopened. A payment the customer says they have made never expires on a timer.
- **Underpayments.** A customer who paid less chooses to pay the difference or to ask for a refund, within three days. If they do neither, the request is closed and its personal data deleted a day later, but the amount received and the bank credit, with the sender name the bank shows, stay in the business record. A refund request is never closed automatically, so the sealed account details are not lost before the refund is paid. When the refund is paid the details are wiped and the request is purged a day later.
- **Requests waiting on the customer** beyond 14 days close and are purged. No service uses this state yet.
- **The deletion itself.** A scheduled job deletes the request's files from storage first and only then clears the database rows. If any file cannot be deleted the request is left for the next run, so personal data is never deleted while a copy of the documents remains. A second daily job deletes any stored file that no request refers to.
- **What survives.** The request reference, the service, the quoted price, the payment status and amounts, dates, a fingerprint (checksum) of each file, the delivery status, the customer profile and consent records, and a row that lets the after-deletion notice be sent. No answers, files, names on payments or timeline remain.
- **Backups.** Deleting a file removes it from storage at once. Database rows persist in provider backups for the backup window, so the honest wording is removal from backups within that window. The free plan keeps none.
- **Staff working copies.** Documents are prepared in Word on designated computers. Rules: a folder per request named by its reference only; no cloud-synced folders; disk encryption; afterwards the folder, recycle bin entry, recent-file traces and any WhatsApp or email copy are deleted. Each delivered request creates a deletion task for the operator, who signs it off; overdue tasks are flagged and an admin spot-checks. This depends on people following a procedure, and cannot be enforced by the platform.
- **No resend after the grace period** for a customer's own loss: a new request is the route, except where the delivery log shows a platform fault.

## 7. Consent and notices

The design has three levels: account terms and privacy notice acknowledged at first sign-in; a service-level summary shown before any data is collected; and a separate, unticked consent only for optional uses such as marketing, never bundled with the service. Consent is given only by the customer's own action, never recorded by staff, and a review-and-approve step comes before anything is submitted on a customer's behalf. Core processing for a requested service is intended to rest on contract. The notice and terms pages and the per-service data-use summary and scope statement exist as **drafts written by the owner and Claude, and have not been reviewed by anyone qualified**. The notice must be reviewed before any real customer sees it.

## 8. Money

Payment is by manual bank transfer to a dedicated business account; there is no payment gateway and no card data. The customer states the sender name, amount and time. An operator then checks the real credit in the bank account, not a screenshot, records it, and confirms it against the payment. One bank credit can confirm only one payment. Work begins only after confirmation. An exact amount is paid, less is underpaid, more is overpaid (work starts for paid and overpaid). Refunds are recorded; a refund of an underpayment goes to the account the customer gives, and only an admin can open those details or record the refund as paid. Prices are held in an append-only history, and an old price is shown struck through only during a labelled promotion with an end date. The four current prices are placeholders marked as test prices.

## 9. The emails the platform sends

| Email | To | Contains |
| --- | --- | --- |
| Delivery | The customer's verified address only | The finished files as attachments, the reference, the deletion date and what to do next |
| Deletion warnings (two) and notice (one) | The customer | The reference, the date, a link to their request page. No name or document title (draft wording) |
| Staff welcome and access-changed | The staff member | Their name, roles and doors, what each allows, how to sign in with their own Google account and authenticator, and working rules (draft wording) |
| Staff test email | The admin, to their own address | A short test message |

Emails carry no password, no one-time code and no sign-in link. Reminder emails for test requests are never sent to real addresses.

## 10. Security controls, in brief

Browsers hold no privileged keys. Row-level security is on every table. Sensitive operations go through the server layer or database functions that check the caller, lock the rows they change and write the audit row in the same transaction. Staff need two-step verification, a live session limited to 10 minutes idle and four hours in total, one session each, and the server's proof on every request. Operators are limited to their doors in every staff function and in direct table reads. Customer files sit in a private bucket with no public path. Logs record the kind of failure and an error code only. A secret-leak scan runs after every build and fails if any server secret appears in the browser code. The platform has about 450 automated unit tests and about 500 database checks, and each change is also tested by deliberately breaking the code to confirm the tests fail. None of this is a security audit. A security review and a load test are planned before launch.

## 11. What is not built, and what is not yet verified

Not built: a payment gateway; the WhatsApp business API; expiring-link delivery; virus scanning of uploads; the admin template manager (so a service cannot yet be published, and no service is open to customers); the reviewer's screens; the research service; Yoruba, Hausa and Pidgin text on the screens (English only); a screen for staff to see the job log; reassigning a request from one operator to another.

Not yet verified live: everything on Cloudflare (the scheduled jobs, the free plan's CPU and call limits, the staff proof header through the gateway); a real email through Resend from a verified domain; the Supabase terms on commercial use; and that the platform behaves under load.

## 12. Questions for the data protection adviser

1. Must the business register with the Nigeria Data Protection Commission as a controller or processor of major importance, and with what fees and deadlines?
2. Which lawful basis applies to each service? The owner's view is contract for the requested service, and separate unticked consent for optional uses only.
3. Transfers abroad: the database is in a European region, the site is served from a global network, and email passes through a provider whose processing location is unknown. What notices, contracts or safeguards are needed?
4. Please review the draft privacy notice, terms, deletion schedule, the no-resend policy, and the statement of what is kept after deletion, including that the deleted request stays linked to the customer's account.
5. Some registration portals forbid sharing logins. Is a one-time secret handled only by the assigned operator, shown once and wiped, acceptable? Which services should we not offer?
6. How should access, correction and erasure requests interact with automatic deletion and the retained business record?
7. Are the staff working-copy controls enough (folder by reference, disk encryption, deletion tasks with sign-off)?
8. What is the breach notification process and timeline?
9. Some customers may be under 18 (for example school candidates). What changes?
10. What must the notice say about backups, given that the free plan has none and the paid plan keeps seven days?
11. A refund request carries a bank account number, account name and bank. It is encrypted, shown only to an admin with a recorded reason, and wiped when paid. Is this adequate, and does it change the notice shown before the form?
12. Scheduled emails: two warnings and an after-deletion notice. Does the notice, which confirms that a deletion happened, raise a concern? A row with no personal data is kept so it can be sent.
13. An unpaid or unsettled request has its personal data deleted about a day after it expires. Is that proportionate, and should the customer be told by email? At present they are not.
14. The CV's personal-details group is treated as sensitive by precaution, including state of origin and local government area, which can point to ethnic origin. Please confirm which fields are sensitive under the Act.
15. Staff data: names, work email addresses, access, and a log of what each person did. What basis, notice and retention apply to staff, and should staff be told about the audit log?
16. Registered staff receive a welcome email at the address the admin typed. Is any step needed to confirm the address belongs to the person?
17. How long should the audit log be kept?
18. Operational logs on the hosting platform contain request addresses (which include the request reference) and failure codes. Does their retention period need to appear in the notice?
19. The job log (counts only, 45 days): does it need to appear in the notice?
20. Is the public wording of the research door ("we guide the structure, the method and the checking; the work stays yours") acceptable for an institution-facing service, and what do the rules of the institutions the customers attend say about outside help?

## 13. Questions for the accountant

1. Business registration and the tax treatment of service income received by bank transfer.
2. How long must payment records be kept? This sets the retention of the minimal business record.
3. Is a dedicated business account required for receipts?
4. Treatment of refunds, and of costs billed in US dollars while prices are in naira.
5. VAT or small-company thresholds that affect how prices are shown.
6. A customer who pays less and does nothing has their request closed after three days; we keep the amount received and the bank credit. How long may we hold that money, how should it be treated in the accounts, and how should a later claim be verified? A customer who asks for a refund is paid to the account they give.

## 14. Question on consumer pricing

The site may show an old price struck through beside a lower offer price, only during a labelled promotion with an end date, and the old price is the genuine standard price. Do Nigerian consumer-protection rules restrict reference-price comparisons, and what evidence of the standard price should be kept?

## 15. Decisions the owner has made and assumptions not yet confirmed

Decided: bank transfer only at launch; Google sign-in only; the shortest retention period that works; separate staff and customer accounts; admin-managed staff; operators limited by door; English only at launch; a trial on free plans, with a review at three months.

Assumed and not confirmed: the four placeholder prices; the sender address `hello@olutechworld.com`; the main site address `digitalhub.olutechworld.com`, the one place to sign in; the door sub-domains `cafe.`, `research.` and the reserved `lab.`; the 14-day grace period for CVs; the 24-hour purge window for unpaid requests; the 24-hour buffer after a customer confirms; the 45-day job log; the reminder, notice and staff-email wording; the lists of reasons an operator may give to view personal details; and the file count and size limits.
