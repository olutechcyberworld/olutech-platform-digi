# Status of the specification's open items (Section 16), 22 November 2026

Legend: Decided = settled now. Research = checked from public pages, still to confirm. Needs you = your decision. Needs a professional = cannot be settled from public pages.

| Open item | Status | Position |
|---|---|---|
| Phone one-time codes in Nigeria | Decided | Not offered at launch. Google is primary and the emailed link comes when a domain exists. Phone is stored unverified. The cost question returns only if phone verification is reintroduced. |
| Domain | Decided | olutechworld.com, registered on Cloudflare on 22 November 2026. The platform is assumed to live at digitalhub.olutechworld.com. |
| Hosting | Decided, not yet deployed | Cloudflare Workers through the OpenNext adapter (patch 2). Builds and runs in the local Workers runtime with Cache Components off. Start on the free plan; the $5 a month plan if CPU limits bite. Real deployment and CPU behaviour are unverified. |
| Email service | Decided for the trial | Start on a free tier (Resend) behind a provider interface, costing nothing recurring. Review at the end of month three against real numbers and decide on Cloudflare Email Sending and the paid Workers plan. Confirmed on Resend's own pages on 30 November 2026: the free plan allows 100 emails a day and 3,000 a month (sent and received both count), and an email can carry attachments up to 40 MB after Base64 encoding. Resend will not send to anyone but the account owner until the sending domain is verified. Re-check before launch. Where Resend processes data is unconfirmed and is a transfer question for the adviser. Cloudflare Email Sending is a beta that needs the paid plan. |
| Naira prices and break-even | Needs you | Break-even = total fixed monthly costs divided by margin per completed request. Needs your prices and the hosting and email costs. Patch 0006 seeds four TEST PLACEHOLDER prices for the CV service (base, academic format, cover letter, extra revision) so the journey can be tested; they are not real prices. Add the real ones as new rows in the price history before launch. |
| Exam bodies and regulators (scratch cards, assisted payments, result checking, visa and scholarships) | Needs research | Group C is not in the first release. Check official sources per service before it is built. Not done in this phase. |
| Official notices (NYSC, NERD, JAMB) | Needs research | Needed before the NERD service in phase 5. Each template carries a verify-by date. Not done in this phase. |
| Data protection (registration, lawful basis, transfers, notices, no-resend policy, tax, record retention) | Needs a professional | A briefing with the exact questions is ready in `docs/ADVISER-BRIEF.md`. The EU region choice makes the transfer question concrete. |
| WhatsApp business API | Deferred | Revisit when manual logging becomes the bottleneck. Nigerian rates still unconfirmed. |
| Synthetic voice | Deferred | Needs fluent staff to approve samples. |
| Igbo | Deferred | Add when someone on the team can serve it. |
| Free plan commercial use and upgrade triggers | Research, unresolved | Sources disagree: a community answer and a blog say commercial use is allowed, while another article calls the free tier a non-commercial sandbox. Get written confirmation from Supabase before launch. You still need to set the numbers for the upgrade triggers. |
| Prices | Decided | Admin-managed append-only price history with a struck-through old price shown only during a labelled promotion (amendment A1). Whether Nigerian consumer-protection rules restrict reference prices is a question for the adviser. |
| Staff accounts | Decided | Admin-created and managed, separate from customer accounts, two-step verification enforced by the database (amendment A2). |
| Door 3 | Deferred | Designed separately against the shared ticket record. |

## Hosting findings
- Vercel's free Hobby plan is for non-commercial use, so it cannot host the live service.
- Original Firebase Hosting is static only. Firebase App Hosting runs full Next.js but needs the pay-as-you-go Blaze plan.
- Cloudflare Workers runs the full application through the OpenNext adapter, keeping the single-application design (D14, Section 12). Tested locally in the Workers runtime: pages, proxy redirect and route handlers work with Cache Components off, and fail with it on. The adapter marks Node proxy support as experimental. Compressed upload was about 1.8 MiB.
- Free plan: 100,000 requests a day, 10 ms CPU per request. Paid plan: $5 a month minimum. Cloudflare's own pages disagree on the Worker size limit; the app is under the lower figure.
