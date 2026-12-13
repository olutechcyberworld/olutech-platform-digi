# Guide for patch 0013: staff team, two doors, landing page, domain and email

*Applies after patch 0012. Read only this file. About two hours, most of it the email and domain set-up in Step 3 and the tests in Part 4.*

## 1. What this patch does

**Staff are now registered by an admin, on a new Team page.** You enter a person's name and Google address, choose whether they are an admin or hold roles, and choose which roles in which door. There are two doors: the digital cyber cafe and assisted research support. The roles are operator and reviewer, and one person may hold several roles, in either or both doors. An admin does everything and needs no roles ticked. The admin can later change a person's access, resend their welcome email, or deactivate them. SQL is no longer needed to add staff.

**Every person you register or change is emailed**: what they hold, what each part allows, how to sign in with their own Google account and authenticator, and the working rules. The email says plainly where a screen is not built yet (there is no research service open, and reviewers have no screen yet).

**Operators are limited to their doors.** A cafe operator sees only cafe payments and work. A research operator sees only research ones. Admins see everything. The limit is in the database, not only on the screens, and it covers the queues, opening a request, downloading its files, confirming payments, delivering and signing off deletion. Taking a door away, or deactivating someone, hands their open requests back so another operator of that door, or an admin, can take them, and deactivating signs the person out at once.

**The front page is two doors with one sign-in.** The landing page offers *Digital cyber cafe* and *Assisted research support*. Until a door has a published service, its page shows the brand's own "opening soon" message, and so does any link to a service that is not open. Test accounts also see the draft services of a door, marked as test mode, so you can still reach the CV service. The old all-services page now sends visitors to the doors.

**Email and the domain are set up before any deployment** (Step 3): a mailbox for `hello@olutechworld.com`, the sending domain verified in Resend, and a **Send a test email to me** button on the Team page that proves it works.

**One consolidated adviser document** (`docs/ADVISER.md`) and **this new way of delivering guides** (`docs/START-HERE.md` no longer changes; each patch brings its own guide).

## 2. What you need to decide

I made these choices so the work could go ahead. Reply with the number and your correction for any you want changed. A reply of "agreed" accepts them all. None of them blocks the tests.

| # | Question | My proposal | Why |
| --- | --- | --- | --- |
| D1 | Host name | The whole platform lives at `digitalhub.olutechworld.com`. The doors are routes: `/cafe` and `/research`. Staff are at `/staff`. The main `olutechworld.com` is left free for the brand's own site. | One site means one sign-in works everywhere with nothing extra to configure. A door can be given its own sub-domain later by adding a redirect, without changing the platform. |
| D2 | When is a door "open" | A door is open when it has at least one published service. There is no switch to flip. | It cannot be forgotten, and the page is honest by itself. |
| D3 | Sending address | `Olutech Cyberworld DigitalHub <hello@olutechworld.com>`, and replies to that address are forwarded to your own inbox. | Customers can answer an email, and you read it in the inbox you already use. |
| D4 | Sending domain in Resend | The root domain `olutechworld.com`. | Resend's own advice is a sub-domain, because it keeps the sending reputation apart. I chose the root so that one address both sends and receives. The sending records go on a `send` sub-domain, so they do not clash with the mailbox forwarder. If you prefer a sub-domain such as `mail.olutechworld.com`, say so and I will adjust the address. |
| D5 | A person who is an operator or reviewer of neither door | Not allowed. A person is either an admin or holds at least one role in one door. | A person with no access cannot do anything. Deactivate instead. |
| D6 | An enquiry with no service yet (no door) | Any operator may handle it. Once staff attach a service it belongs to that service's door. | Section 6 of the design: staff choose the template, which is what gives a request its door. |
| D7 | Reviewers | Registered and emailed, but they have no screen yet. Their home page says so. | The review screen belongs to the template manager (phase 4). |
| D8 | Who can register staff | Only an admin signed in with two-step verification. An admin cannot change or deactivate themselves; another admin does it. | So nobody locks themselves out by mistake. |
| D9 | Staff address rules | An address that already has a customer account cannot be registered as staff. Staff use a Google account of their own. | The design keeps staff and customers apart. |
| D10 | Public wording of the two doors | The texts on the landing page and the door pages are drafts. The research door says: "Guided help with project and report work. The work stays yours: we guide the structure, the method and the checking." | It must not promise to write for the student. The adviser must confirm it (question 20 in `docs/ADVISER.md`). |

## 3. Steps

### Step 1. Apply the patch

From the project folder, with `git status` clean:

```
git apply 0013-staff-doors-landing-email.patch
npm install
npm run check
```

Expect `npm run check` to end without errors and report 33 test files and 450 tests passing. Commit it (`git add -A`, `git commit`) after checking that `git status` lists no file starting with `.env` other than `.env.example` (the blank template, which this patch changes). Your real `.env.local` must never appear.

### Step 2. Run the database file

In the Supabase SQL editor, paste and run `supabase/migrations/20261211000100_staff_team_and_doors.sql`. Then run these checks:

1. `select count(*) from public.applied_migrations;` should now return 17.
2. `select s.email, s.role, a.role as held, a.door from public.staff_users s left join public.staff_assignments a on a.staff_id = s.id order by 1;` Your admin shows role `admin` and no assignment. Anyone registered earlier shows their role in both doors (door 1 and door 2): the file gave them both so nothing stops working, and you can narrow them on the Team page.
3. Run the file a second time. It must finish without an error.

### Step 3. The domain, the mailbox and the sending email (do this now; nothing is deployed)

You do this in your own Cloudflare and Resend accounts. I cannot reach either, so the steps are from their current documentation. If a screen is labelled differently, follow the intent and send me what you see.

**3a. A mailbox for `hello@olutechworld.com`.** In the Cloudflare dashboard open your site `olutechworld.com`, then Email, then Email Routing. Turn it on. Add your own inbox as a destination address, and click the verification link Cloudflare emails to it. Create a custom address `hello` that forwards to that destination. If Cloudflare offers to add its mail records (MX and SPF) to your domain, accept. Check it: from a different email account, send a message to `hello@olutechworld.com`. It should arrive in your inbox within a minute or two. Email Routing only receives and forwards; sending is done by Resend (3b).

**3b. Verify the sending domain in Resend.** In Resend open Domains, then Add Domain, and enter `olutechworld.com`. The simplest way is the **Sign in to Cloudflare** button on that page, which adds the records for you. The manual way, which Resend documents, is to add in Cloudflare DNS exactly the records Resend shows: an `MX` record named `send`, a `TXT` record named `send` (the sending policy, called SPF), and a `TXT` record named `resend._domainkey` (the signature, called DKIM). Rules that matter: paste only the left part of each name (`send`, not `send.olutechworld.com`); set each record's proxy status to **DNS only** (grey cloud); if Resend says a priority is already used, use 20 or 30; and a newer domain may show `CNAME` records instead of MX and TXT, in which case add what Resend shows. Never create a second SPF `TXT` at the same name as an existing one. Then press Verify in Resend. It is often a few minutes and can take up to 72 hours. Wait until the domain shows Verified.

**3c. Make an API key and put it in `.env.local`.** In Resend open API Keys and create a key with **Sending access**, limited to the domain `olutechworld.com`. Copy it once. Never paste it into a chat. In `.env.local` set these three lines (replace the existing ones; the file already has them with `log` and blank values):

```
EMAIL_PROVIDER=resend
RESEND_API_KEY=re_your_key_here
EMAIL_FROM="Olutech Cyberworld DigitalHub <hello@olutechworld.com>"
```

Stop `npm run dev` and start it again so it reads them.

**3d. The contact address on the "opening soon" pages.** Once the mailbox in 3a works, add this line to `.env.local` and restart `npm run dev`:

```
NEXT_PUBLIC_CONTACT_EMAIL=hello@olutechworld.com
```

Leave it blank if you would rather not show an address yet.

**3e. Optional, recommended later: a DMARC record.** It tells receiving mail servers what to do with mail that fails the checks. In Cloudflare DNS add a `TXT` record named `_dmarc` with the value `v=DMARC1; p=none; rua=mailto:hello@olutechworld.com`. `p=none` only reports, and blocks nothing. Add it only after Test T6 shows your mail passing.

**What you do not do now.** Do not attach the domain to the Cloudflare Worker, and do not change the Supabase Site URL or the Google sign-in addresses. Those belong to the deployment guide, which I write after you have tested this patch. The host name `digitalhub.olutechworld.com` is decided (D1) but not used yet.

## 4. Tests to carry out

You need up to five people signed in at once, so each needs a browser or browser profile of their own. Windows of one browser share their sign-in, so two private windows of the same browser cannot hold two different people. A workable layout:

| Person | Where |
| --- | --- |
| You, as admin | Chrome, normal window |
| Your customer test account | Chrome, private window |
| The cafe operator (a second real Google account that you control) | Firefox, normal window |
| The research operator (a third real Google account) | Firefox, private window |
| The reviewer (a fourth real Google account) | Edge, or a second browser profile |

A spare Gmail address works as a Google account. An address with a `+` in it does not work, because Google signs you in as the plain address. You do not need all of them at the start; T7 to T9 introduce each one when it is needed.

Run `npm run dev` and watch its terminal. If the email is not yet set up (Step 3 not finished), the emails are printed in that terminal, with the address masked, so you can still test everything except delivery.

**T1. The landing page.**
Do: sign out, and open http://localhost:3000.
Expect: the heading "Two doors, one sign-in" and two cards, *Digital cyber cafe* and *Assisted research support*. The header carries both names and Sign in. There is no "Services" link.

**T2. A door with nothing open.**
Do: open http://localhost:3000/cafe and then /research, signed out.
Expect: on each, a short message "<door name> is opening soon" with the brand name, a button back to the doors and a link to the other door. If you set the contact address in 3d, "Questions? Write to hello@olutechworld.com". No "not found" and no error.

**T3. A link to a service that is not open.**
Do: open http://localhost:3000/services/cv-writing signed out, then http://localhost:3000/services/anything-at-all, then http://localhost:3000/services.
Expect: the first two show "This service is not open yet" with the brand message, and no hint that a CV service exists. The third sends you to the landing page.

**T4. Test mode.**
Do: sign in at http://localhost:3000/signin with your customer test account. Open /cafe.
Expect: the "opening soon" message and, beneath it, a box "Test mode: not open to customers yet" with the CV service. Opening it works as before. Sign out and check /cafe again: the box is gone.

**T5. The Team page, as admin.**
Do: sign in at /staff/signin as your admin (code from your authenticator). Open Team in the staff menu, or the Team card on the staff page.
Expect: "Register a staff member", a list with you in it marked "(you)" as Admin, and "Check the email service". You have no Deactivate or Resend buttons on your own row.

**T6. The email service.**
Do: press **Send a test email to me**.
Expect: a banner "The test email was handed to the email service (resend)". Within a minute the email arrives in your inbox. If you are still on the log provider, the banner names `log` and the terminal prints it. Once it works for real, open the email in Gmail, choose Show original, and check that SPF and DKIM both say PASS. If you skipped Step 3, expect a banner saying the email was not sent and why.

**T7. Register an operator.**
Do: on the Team page enter the second Google account's name and address. Choose "Operator or reviewer", tick **Operator** under *Digital cyber cafe* only, leave English ticked, and press Register and send welcome email.
Expect: a banner "The person is registered" and "The email was handed to the email service". The list shows the person with "Operator, Digital cyber cafe" and "Has not signed in yet", and "Welcome email sent" with a time. The email arrives at that address. Read it. It should name the role, list the six steps of an operator's work, say how to sign in, and say nothing untrue (no research service is open). Check the links: only one, the staff sign-in address.

**T8. The new person signs in.**
Do: in the cafe operator's browser sign in at /staff/signin with the second Google account and set up its authenticator (the same steps as for you: archive Part 4b, step 3).
Expect: the staff page says "Signed in as <name>. You hold: Operator, Digital cyber cafe." It shows Payments and Work, no Team card, and the Team link opens a page that says only an admin can use it. In the admin window the list now shows the person without "Has not signed in yet".

**T9. The door lock.**
Do: first register the third account as an operator of **Assisted research support** only, in the same way as T7. Sign in as that person in the research operator's browser. Then, as your customer test account, make a new test request and press I have paid (archive Part 4b, step 5).
Expect: the cafe operator's Payments page lists the request. The research operator's Payments page does not list it. Now, as the cafe operator, record a bank credit and confirm the payment (archive Part 4b, steps 6 and 7). The request appears under Work for the cafe operator. It does not appear for the research operator or on their Payments page. As admin you see all of it.

**T10. A reviewer.**
Do: on the Team page register a fourth address (or change the research operator for this test) as a **Reviewer** only, in either door, and sign in as that person in the reviewer's browser.
Expect: the staff page says "You hold: Reviewer, ...", shows a Review card saying nothing is there to review yet, and no Payments or Work. The welcome email says the same.

**T11. Taking a door away.**
Do: as admin, open "Change name, access or languages" on the cafe operator and untick Operator under the cafe, tick Operator under research, and save. (The cafe operator should have your T9 request open.)
Expect: a banner "Saved.", "The email was handed to the email service." and "1 open request was handed back, so another operator of that door (or an admin) can take it." The person receives an email "Your access ... has changed" listing Operator, Assisted research support. In their window, reload: the T9 request is gone from their Work, and opening it directly is refused with "That request belongs to the other door". As admin, the request still shows in Work with no assignee.

**T12. Deactivating.**
Do: with the research operator still signed in in their browser, deactivate that person on the Team page.
Expect: the banner "deactivated and signed out", and "Inactive" on their row. In their window, reload any staff page: you are sent to the sign-in. They cannot get in again. Reactivate them: the banner says they sign in afresh, and they must do the Google and authenticator steps again.

**T13. Refusals.**
Do, one at a time, on the registration form: use your customer test account's address; register the address of someone already on the list; leave every roles tick empty with "Operator or reviewer" chosen; enter `nobody` as the address. Then try to find Deactivate or Change on your own row.
Expect: a plain message each time (the customer address "already has a customer account"; "already registered"; "Choose at least one role and door"; "does not look like an email address"). Your own row has no buttons.

**T14. Resend.**
Do: press **Resend welcome email** on a person's row.
Expect: a banner "The email was handed to the email service", and the person receives the welcome email again with their current access.

**T15. Everything still works.**
Do: run `npm run check`, then `npm run build`, then `npm run check:leak`.
Expect: all three end without errors, and the last prints that none of the secrets appears in the build output.

## 5. If something fails

Send me the test or step number, the exact words on the screen or in the terminal where `npm run dev` runs, and for a database step the exact error from the SQL editor. For an email problem also send what Resend shows for the domain (Verified, Pending or Failed) and which records it lists, but never the API key. For a Cloudflare screen that looks different from what I described, say what you see and I will adjust the guide.

If a staff person cannot sign in after you register them, check that the Google account they use is exactly the address on their row, and look at the row in the SQL editor: `select email, active, auth_user_id from public.staff_users;`.

## 6. Decisions recorded

*These are to be folded into `docs/SPEC-AMENDMENTS.md` when the older notes are consolidated.*

**A25. Staff team and doors (patch 0013).**

*Settled by you on 12 December 2026.* Staff are registered and managed by an admin. There are two doors for now. Operators are separate per door, and so are reviewers. One person may hold several roles, assigned by an admin. An admin can do all of it. Registered staff receive an email with their role, what it allows and how to do it. The domain, sub-domain and email provider are configured before anything is deployed, with the brand's own message shown wherever a door or service is not yet open.

*Built.* A person holds a set of (role, door) assignments in `staff_assignments`, or is an admin. The old `staff_users.role` is kept as a summary (admin, operator if any operator assignment, otherwise reviewer) and is kept in step by the database. A helper `staff_serves_door` decides whether the signed-in person serves a door (an admin always; an operator for the doors assigned; a request with no door, any operator; a reviewer none), and the nine functions that check who owns a ticket, the two queues and the direct table reads each call it. A test fails if a function that checks ownership has no door check. The admin functions (`staff_team`, `staff_register`, `staff_update_access`, `staff_set_active`, `staff_note_welcome`) refuse anyone but an admin with two-step verification, validate their inputs, and write an audit row. Releasing work: removing an operator door hands back that person's in-progress and delivered requests in the door (and their deletion tasks); removing every operator role hands back all of them, including enquiries; deactivating hands back all and ends the live session. A request awaiting payment is not open work and stays assigned.

*Assumed, to confirm.* Items D1 to D10 in Part 2. The wording of the welcome email (`src/lib/staff/welcome-email.ts`), the door texts (`src/lib/i18n/en.ts`, `doors`), and that a person who loses a door keeps nothing assigned in it.

*Not done, and why.* Reassigning a request directly from one operator to another (released work is picked up instead). A page listing late work. Moving every staff function behind the server layer (deferred, as before). The reviewer's screens (they belong to the template manager). Other languages for the staff emails and the screens (phase 6).

*The Team page does not change a person's address.* An address is the identity they sign in with. To change it, deactivate the person and register the new address.

## 7. What comes next

The deployment guide, rewritten for the Cloudflare trial now that the email and the domain are settled. After it, phase 4: the admin template manager, which lets two different people approve and publish the CV service, and gives reviewers their screen. Until a service is published, both doors show the brand's "opening soon" message to the public.
