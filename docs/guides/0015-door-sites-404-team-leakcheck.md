# Guide for patch 0015: the door sites, the 404 page, the Team link and the leak check

*Applies after patch 0014 (the UI redesign). Read only this file. About an hour, most of it the visual checks in T1 and T2.*

## 1. What this patch does

It answers your notes on patch 0013, and uses the design and marketing skills you added.

**Each door has its own marketing page.** `/cafe` is the page for *Olutech Digital Cafe* and `/research` for *Olutech Digital Research Desk*, using the official names from your master landing page. Each markets that door only: a headline and a short promise, what the door can do for you (five rows each), where the line is between what we do and what stays with the customer, the four steps of a request, what to expect, seven questions, and a closing call to action. Neither says which services are open or not open yet; the visitor learns that at the service itself. The pages are static, so they load fast and need no database.

**The doors are now sub-domains** (your D1). When the setting `NEXT_PUBLIC_ROOT_DOMAIN` is `olutechworld.com`, `cafe.olutechworld.com` shows the cafe page at its front address and `research.olutechworld.com` the research page. Every other address on a door's sub-domain (sign-in, account, services, staff) is sent to the main site, which stays the one place where a person signs in: that is the "one lock". `lab.olutechworld.com` is reserved and goes to your master page until that platform exists. The header, the home page and the 404 page link to the doors' real addresses. On your own computer the setting is blank and the doors are the routes `/cafe` and `/research`, as before. Your master landing page stays a separate project and is never served by this one.

**A custom "Are you lost?" page** for any address that does not exist, with a button to the home page (your master page when the shared domain is set) and one button for each door. My call was a page, not an automatic redirect: a redirect hides a mistyped address from the person who made it, and a real missing page should answer 404.

**The Team link is for admins only, and so is the page.** Three separate layers, so hiding a button is not the protection: the link is not even put in the page for anyone else; the page itself answers a real 404 (decided before anything is sent) to an operator or reviewer, so it cannot be told apart from an address that was never there; and every Team action, and the database underneath, still refuse anyone who is not an admin with two-step verification.

**The secret-leak check reads `.env.local`.** `npm run check:leak` now reads your keys from the same files the build reads (`.env.production.local`, `.env.local`, `.env.production`, `.env`), so nothing has to be exported first. It prints which secrets it checked, never their values.

**Smaller changes.** `/services` is now a page for test accounts only (every service of both doors, those not open marked); everyone else is sent to the home page. The door names for staff, emails and screens are the official short names, *Digital Cafe* and *Digital Research Desk*. `DESIGN.md` records the new screens and rules. `docs/ADVISER.md` is updated where the doors changed.

## 2. What you need to decide

I made these choices so the work could go ahead. Reply with the number and your correction; "agreed" accepts them all. Only D1 changes anything you do at deployment.

| # | Question | My proposal | Why |
| --- | --- | --- | --- |
| D1 | What the door sub-domains do | They are the **front doors**: marketing page, then everything else goes to one main site, `digitalhub.olutechworld.com`, where people sign in and manage requests. Three hostnames point at the same site: `digitalhub.`, `cafe.`, `research.`. | One sign-in place needs no shared cookies and no changes to the emails and sign-in return addresses. The alternative is to run the whole app on each sub-domain with a shared sign-in cookie across `.olutechworld.com`. It is possible later, but it means per-door addresses in every email and a cookie every sub-domain can read. Say which you want. |
| D2 | Hostnames to attach later | The same Cloudflare Worker gets `digitalhub.`, `cafe.` and `research.` as custom domains. `lab.` can stay unattached until that platform exists. | One site, one deployment. |
| D3 | `NEXT_PUBLIC_ROOT_DOMAIN` | Blank on your computer; `olutechworld.com` only on the deployed site. | Locally the doors are routes. |
| D4 | The cafe's five families | CVs and letters; document preparation; formatting and proofreading (PDF merge, split, compress; handwritten notes to Word or Excel); digital design and media; registrations and results (guided). | The first three and your list of document processing come from your notes and the design. **Digital design and media is worded generally from your list** (flyers, posters, cards, photo and file conversion). Confirm what you actually offer, or tell me to cut it. |
| D5 | The research door's five problems | Similarity reports; passages flagged as AI-written; referencing; report to journal manuscript; feedback on a draft. It speaks to undergraduates, postgraduates, early-career researchers and professionals. | From your notes. On the AI-flagged passages I took a firm ethical line: we help the person restore their own voice and evidence, and we say plainly that we do not promise to pass any detector and do not help disguise machine-written text. Tell me if you want it softer or stricter. |
| D6 | The independence wording on the cafe page | "We are a private service. We are not part of JAMB, WAEC, NECO, NABTEB, NBAIS, NYSC, NERD or any school or government body, and we cannot promise admission, clearance or a result." | You asked for it reframed this way. It states what we are **not**, which needs no approval. **Whether you may offer those services at all (for example as a registered CBO) is separate, still unverified, and a question for the adviser**; the page does not claim any approval. |
| D7 | Service slugs the marketing links use | Cafe: `cv-writing`, `document-preparation`, `document-formatting`, `digital-design`, `registrations-and-results`. Research: `similarity-guidance`, `ai-text-review`, `referencing-support`, `manuscript-preparation`, `draft-feedback`. | When a service is created it must use its slug, or its link shows the "not open yet" message. Only `cv-writing` exists today. |
| D8 | What "home" is | The 404 page's home button goes to `olutechworld.com` when the shared domain is set, and to this site's home page otherwise. The main site's own `/` stays a "two doors" page for now; it could later redirect to your master page. | Visitors are not stranded; nothing is lost. |
| D9 | The brand name | Left as it is in the header and footer. The doors use the official names. The new public name is not applied anywhere in the code yet, as you said the rename is deferred. It is one string (`brand` in `en.ts`), plus the logo, so renaming later is small. | No code change was asked for. |

## 3. Steps

### Step 1. Apply the patch

From the project folder, with `git status` clean:

```
git apply 0015-door-sites-404-team-leakcheck.patch
npm install
npm run check
```

Expect `npm run check` to end without errors and report 38 test files and 519 tests passing. Commit afterwards (`git add -A`, `git commit`) after checking that `git status` lists no file starting with `.env` other than `.env.example`.

### Step 2. There is no database file this time

Nothing to run in the SQL editor.

### Step 3. Settings

Nothing is needed on your computer. The new line `NEXT_PUBLIC_ROOT_DOMAIN=` is in `.env.example`; leave it blank in `.env.local` except for test T8.

### Step 4. Build and check for leaked secrets

With your real keys only in `.env.local`, and nothing exported:

```
npm run build
npm run check:leak
```

Expect the second to print `OK: none of the N secret value(s) ... appears in the build output.` and a line `Checked: ...` that names every secret it checked. If it says `SUPABASE_SECRET_KEY is missing or too short`, the key is not in `.env.local` (or is blank).

## 4. Tests to carry out

Run `npm run dev` and use http://localhost:3000. Check each visual test at phone width (about 375 pixels: use the browser's device toolbar) and at desktop width (about 1440).

**T1. The cafe page.**
Do: open /cafe signed out.
Expect: the deep green hero with "Olutech Digital Cafe" and "Cyber Cafe & Digital Services", the headline "The cyber cafe counter, on your phone.", a card "People bring us" with five lines, and two buttons. Below it: "What we can do for you" as five ruled rows (a title and a sentence on the left, three specifics and a button on the right; on a phone the title comes first and everything stacks), then three short columns "What we do, and what stays with you", the numbered line of four steps (the line draws in as it enters), a green band "What to expect", seven questions that open and close (also with the keyboard: Tab to a question, Enter or Space), and a bright closing card.
Also expect: no horizontal scrolling at 375 pixels; no text cut off in the hero card; buttons easy to tap; nothing anywhere that says a service is open, not open or coming soon.

**T2. The research page.**
Do: open /research signed out.
Expect: the same structure with its own words. The hero shows the line "For undergraduates, postgraduates, early-career researchers and professionals who write reports." and a card "How the guidance works" with three lines marked *You*, *We*, *Then you*, ending "We guide. We do not write it for you." Five rows of problems. The "Where the line is" columns include "What we will not do".

**T3. The service links.**
Do: on /cafe press "Start with a CV", then go back and press "See document preparation".
Expect: the first goes to /services/cv-writing and the second to /services/document-preparation. As a visitor both show "This service is not open yet" with the brand message (this is the same message you approved in patch 0013). As your customer test account, the first opens the CV service.

**T4. The test-account services page.**
Do: open /services signed out, then signed in as your customer test account.
Expect: signed out, you land on the home page. As the test account, "Test mode: every service" with a card for each door, listing the CV service with no note (if it is live) or with "not open yet" (while it is a draft).

**T5. The "Are you lost?" page.**
Do: open /nothing-here, and /services/x/y/z.
Expect: a card with the logo, "Are you lost?", a sentence, "Go to the home page", and "Or go straight to a door" with a button for each. In the browser's developer tools (Network tab) the first request shows status 404. Nothing redirects by itself.

**T6. The Team link, three ways.**
Do: sign in as an admin, then as an operator (another browser; see the layout in the guide for patch 0013), then as a reviewer.
Expect: the admin sees Team in the sidebar and on the phone strip. The operator and the reviewer do **not**. Then, as the operator, type /staff/team in the address bar: you get the "Are you lost?" page with status 404, not a message about admins. Look at the page source (right click, View page source) and search for `staff/team`: it is not there for the operator. Signed out, /staff/team sends you to sign in.

**T7. The leak check.**
Do: Step 4.
Expect: as described there. It names every secret it checked and never prints a value.

**T8. The sub-domains, simulated on your own computer.** (macOS or Linux; on Windows use `curl.exe` in PowerShell.)
Do: stop `npm run dev`. In `.env.local` set `NEXT_PUBLIC_ROOT_DOMAIN=olutechworld.com`, start `npm run dev`, and in another terminal run:

```
curl -s -H "Host: cafe.olutechworld.com" http://localhost:3000/ | grep -o "Olutech Digital Cafe" | head -1
curl -sI -H "Host: cafe.olutechworld.com" http://localhost:3000/signin
curl -sI -H "Host: lab.olutechworld.com" http://localhost:3000/
```

Expect: the first prints `Olutech Digital Cafe`. The second shows `HTTP/1.1 308` and a `location:` header that ends in `/signin` on your main site address (which is `localhost:3000` locally). The third shows `308` and `location: https://olutechworld.com/`. Open http://localhost:3000 in the browser: the door links in the header and on the page now point to `https://cafe.olutechworld.com` and `https://research.olutechworld.com`, which will not open until the domain is live (that is expected). **Afterwards set the line back to `NEXT_PUBLIC_ROOT_DOMAIN=` and restart `npm run dev`.**

**T9. Everything else still works.**
Do: sign in as a customer and as staff as in earlier guides, and look at the home page, the sign-in page and one staff page.
Expect: nothing looks different, apart from the door names (Digital Cafe, Digital Research Desk) and the header links.

**What I could not do, so please look closely.** I cannot open a browser here, so I have not seen the pages. They are built from the components and rules of the design system from patch 0014 and checked by automated tests, but the spacing and the look are for your eyes. In T1 and T2 note anything that looks cramped, cut off, too tall or too plain, and send me a screenshot and the width you used.

## 5. If something fails

Send me the test number, the exact words printed or a screenshot, and for T1 and T2 the browser and the width. For T8 send the full output of the three commands. Never send a key.

## 6. Decisions recorded

*To be folded into `docs/SPEC-AMENDMENTS.md` when the older notes are consolidated.*

**A26. Door sites (patch 0015).**

*Settled by you in your notes on patch 0013.* Each door is a sub-domain (`cafe.`, `research.`, and `lab.` for the third) of the shared domain, and the master landing page is hosted separately at the root and only links to them. Each door has its own marketing landing page. The Team tab is invisible to everyone but admins, and the page itself is protected too. The leak check must not need keys to be set by hand.

*Built.* See Part 1. The sub-domain behaviour is a small, tested decision in `src/lib/sites.ts` applied by the proxy, so it can be changed in one place. `NEXT_PUBLIC_ROOT_DOMAIN` switches it on.

*Assumed, to confirm.* D1 to D9 in Part 2, and the claims in the ledger below.

*Not done.* A page for each individual service (a service page is generic until a service exists; the door pages link to the slugs in D7). Sharing the sign-in across sub-domains. Marketing for the third door. Any change to the master landing page, which is a separate project. A look at the rendered pages (no browser here).

**Ledger of the claims on the two pages.** For every thing the pages promise, what makes it true. "Built" means the platform does it today and is tested. "Your word" means it is the service as you described it, not yet built. A claim that is "Your word" must be true before the service opens.

| Claim | Basis | Status |
| --- | --- | --- |
| See the price before you pay; each service page shows what we do, what you do and what it costs | Service pages show the scope statement and price | Built |
| Pay by bank transfer; we confirm payment by looking at our bank account | Payments design; the operator confirms against the real credit | Built |
| A reference code for every request, and the request page shows where it has reached | Ticket reference and progress page | Built |
| Finished files arrive by email as files you can save | Delivery by email attachment | Built |
| Files are deleted after a set period; a minimal business record is kept | Scheduled purge; reminders; the record described in `docs/ADVISER.md` | Built, untested live |
| Sensitive answers are encrypted when stored | AES-256-GCM on flagged answers | Built |
| We do not store your portal passwords | The platform stores no passwords | Built |
| You can browse and fill in a request without an account; sign in with Google to submit | Drafts stay in the browser until sign-in | Built |
| CV formats for private sector, public sector and government, academic posts, fresh graduates with NYSC status; two changes included; PDF or Word | The CV service definition | Built (service is a draft) |
| Letters; document preparation; typing, scanning, conversion to PDF; printing or delivery on request | The design, Group A | Your word, not built |
| Proofreading and formatting; PDF merge, split, compress; handwritten notes to Word or Excel | Your list | Your word, not built |
| Flyers, posters, cards; photo and file conversion; files prepared for print or online | Your list ("Digital Design", "Document Processing and Media"), worded generally | Your word, scope assumed (D4) |
| Guided registrations and results; some steps, such as fingerprints, are done by you in person | The design, Group B; the fingerprint requirement for NYSC is **unconfirmed** in the design | Your word; confirm with the official notices |
| Similarity matches explained; you rewrite and we check the result with you; no percentage promised | Your description of the guidance model | Your word, not built |
| AI-flagged passages: we help you restore your voice and evidence; no promise to pass a detector | Your description, with the firm ethical line (D5) | Your word, not built |
| Citations checked against the reference list, in the style required | Your list ("lack of proper referencing") | Your word, not built |
| Restructuring for a journal; abstract, keywords and cover letter drafted with you; no promise of acceptance | Your list ("report into journal manuscript") | Your word, not built |
| The work stays yours; we will not write it; your institution's rules come first | The design's positioning, and the adviser's concern | Policy; adviser to confirm (question 20 in `docs/ADVISER.md`) |
| We are a private service, not part of JAMB, WAEC, NECO, NABTEB, NBAIS, NYSC, NERD or any school or government body | Your wording | A statement of what we are not; no approval is claimed |

**Checked for dark patterns.** The pages use no countdown, no scarcity, no "limited" or "last chance" wording, no invented counts, ratings, testimonials or "trusted by" lines, no guarantee of an outcome, and nothing pre-ticked. Tests fail the build if any of those words appears, or if the copy suggests official standing (authorised, accredited, affiliated). A link to a service that is not open says so plainly.

**A note on the tools.** The web guidance tool I used for the accordion pattern reported that a newer version of itself exists. Update the plugin when you can; nothing here depends on it.

## 7. What comes next

Your call: either the deployment guide (the Cloudflare trial, now with three hostnames and the email settled), or phase 4, the admin template manager that lets two people approve and publish the CV service. The deployment guide cannot be written until you answer D1.
