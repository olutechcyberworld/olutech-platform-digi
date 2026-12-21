# **Olutech DigitalHub: Briefing for the Data Protection Adviser and Accountant**

*Last updated 20 December 2026\. Final internal version prepared for professional review.*

# **1\. How to read this document**

Each statement distinguishes what is built, what is planned, and what has not yet been tested live. The platform is built and tested against a Supabase project, with the master landing page live and service sub-domains awaiting full deployment.

Regulatory status: OLUTECH DIGITALHUB ENTERPRISES (BN 10065354\) is registered with the Corporate Affairs Commission (CAC) of Nigeria, and the business has completed payment and submitted its Nigeria Data Protection Commission (NDPC) Data Controller/Processor registration. The Privacy Notice, Terms of Use, and all three Service Schedules have been finalized internally (dated 18–20 December 2026\) and are ready for professional adviser review.

# **2\. What the business does**

The platform operates as one umbrella brand (Olutech DigitalHub, olutechworld.com) with three service doors behind a unified sign-in:

1. **Olutech Digital Cafe (`cafe.`):** 100% remote assisted online tasks delivered as download-and-print-ready PDFs, tokens, or digital confirmations (CVs, cover letters, document prep, JAMB/WAEC/NECO/NABTEB/NBAIS, NYSC, NERD, TIN, NPC, public CAC availability/status checks). Biometric and in-person services (e.g., plastic NIN e-ID cards, NIMC modifications, JAMB change of course/institution) are excluded.  
2. **Digital Research Desk (`research.`):** 100% remote guided academic research assistance, coaching, technical data analysis, editing, and formatting. Work stays the customer's own—no ghostwriting or selling finished dissertations.  
3. **Digital Lab (`lab.`):** Remote-first embedded systems, IoT, firmware, circuit schematics, and remote troubleshooting, with physical hardware prototyping (breadboard, perfboard, or PCB assembly) offered as a hybrid, milestone-based tier via courier or arranged pickup.

All three doors now have finalized service catalogues and service schedules.

# **3\. Who can see what: customers and staff**

**Customers** sign in with Google (visitors may browse freely; text-only Digital Lab quote requests require no account). The platform stores no passwords and no card numbers. A customer sees only their own requests.

**Staff** use separate accounts and never receive a customer profile. An **admin** registers staff, assigns roles per platform (operator or reviewer), and can deactivate accounts immediately. Staff sign in with Google plus an authenticator app code (2FA), with a 10-minute idle timeout, 4-hour absolute session limit, one live session per person, and server-verified request proofs. Every staff view of sensitive details and every file download is logged in an append-only audit trail.

# **4\. What data is held**

| Data | Examples | Where | Who can read it | Protection | Kept for |
| :---- | :---- | :---- | :---- | :---- | :---- |
| Customer profile | Name, email (Google), optional phone, language, consent records | Supabase DB (EU) | Customer; staff via request screens | RLS; 2FA for staff | While account exists, or 24 months inactive |
| Plain answers | Non-sensitive CV/form content | Database | Customer; assigned operator | RLS | Until purged per schedule |
| Sensitive answers | Personal-details group, referees, NIN, exam/registration numbers | Database (ciphertext only) | Assigned operator, reason logged | AES-256-GCM bound to request & field | Until purged per schedule |
| Uploaded & delivered files | Existing CVs, drafts, final PDFs | Private storage bucket (random path) | Server layer; staff via audited download | Magic-byte type check | Until purged per schedule |
| Payments & refund details | Reference, sender name, amount, bank credit; encrypted refund account details | Database | Door operators / admins (refunds: admin only) | Audited changes; AES-256-GCM for refund details | Sender name cleared at purge; minimal business record kept 6 years; refund details wiped once paid |
| Staff records & audit log | Names, emails, roles, doors, action logs | Database | Admins (staff see own profile) | RLS; append-only audit log | Employed/deactivated audit trail (retention in Q17) |
| Job & operational logs | Scheduled job counts; Cloudflare failure codes | Database / Cloudflare | Admins / Owner | Counts/codes only, no PII | Job log: 45 days; Cloudflare: platform default |

# **5\. Third-party service providers**

| Provider | Function | Location / Status |
| :---- | :---- | :---- |
| **Supabase** | Database, sign-in, file storage | European region. Free plan has no automatic backups; paid plan keeps 7 days. Commercial-use confirmation pending. |
| **Cloudflare** | Website hosting (Workers), DNS, scheduled jobs, **Turnstile** form protection, **Email Routing** (active) | Global network. Forwards `support@olutechworld.com` (privacy/complaints) and `hello@olutechworld.com` (general). |
| **Resend** | Transactional emails for **Olutech Digital Cafe** and **Digital Research Desk** | Processing region to be confirmed (Q3). Verified sending domain required. |
| **Brevo** | Transactional emails for **Digital Lab** | Processing region to be confirmed (Q3). |
| **Google** | Sign-in, and YouTube embeds on Digital Lab (loaded only on click) | Standard Google OAuth / YouTube. |
| **Meta (WhatsApp)** | Optional customer communication | Customers advised not to send passwords, banking details, ID numbers, or documents via WhatsApp. |
| **Business Bank** | Receives manual bank transfers | Dedicated account; no card handling. (Paystack integration pending full site launch.) |

# **6\. Retention & deletion schedule (settled policies for review)**

* **Post-delivery (Cafe & Research Desk):** Deleted **24 hours** after customer confirms saving, or at most **14 days** (CVs, letters, Research Desk) and **7 days** (Cafe registrations). Two reminders sent before deletion, plus confirmation after.  
* **Unpaid requests:** Expire after **72 hours**; personal data purged 24 hours later.  
* **Underpayments:** Customer has **3 days** to top up or request a refund; unclaimed amounts stay in the business record.  
* **Digital Lab unconverted quotes:** Kept for a **maximum of 7 days**, with an **email notification sent before automatic deletion** (updated from 6 months).  
* **Digital Lab completed orders:** Agreement, shared files, and display permission history kept for **6 years**.  
* **Minimal business, payment & consent records:** Kept for **6 years**.  
* **Emails, WhatsApp summaries & security logs:** Kept for **12 months**.  
* **Inactive accounts:** Closed after **24 months** without use.  
* **Upload tickets & anti-abuse counters:** Kept for **48 hours** (unfinished uploads cleared hourly).  
* **Backups:** Database currently keeps no automatic backups on the free plan; Privacy Notice discloses this plainly.

# **7\. Pricing, payments & turnaround**

* **Official pricing:** Governed by the finalized *Virtual Cyber Café Price List* (not placeholder prices). Official portal fees are shown separately from Olutech service fees and are subject to agency updates.  
* **Payment method:** Manual bank transfer at launch using a reference code; operator verifies actual bank credit before starting work. **Paystack** gateway registration will be submitted once all service pages and finalized policies are live.  
* **Fees & FX:** Statutory bank transfer stamp duty (₦50 on transfers of ₦10,000+) and third-party charges (e.g., Remita) are separate from service fees. USD portal payments use current applicable FX rates.  
* **Turnaround tiers (Cafe):** **Standard** (within 24 hours) and optional **Express Priority** add-on (under 1–2 hours). Research Desk and Digital Lab are quoted per milestone.

# **8\. Key questions for the Data Protection Adviser**

1. **Ongoing NDPC compliance:** With CAC (**BN 10065354**) registered and NDPC registration paid/submitted, what annual compliance audit (CAR), renewal, or DPO filing obligations apply?  
2. **Lawful bases:** Confirm contract for requested services, explicit consent for sensitive data, parental consent for under-18s (Section 31 NDPA 2023 / Child's Right Act 2003 threshold of 18), legal obligation for 6-year records, and separate opt-in for marketing.  
3. **Cross-border transfers:** Confirm adequacy/safeguards for Supabase (EU), Cloudflare (global), Resend, and Brevo.  
4. **Finalized public docs:** Review `Privacy Notice — Final`, `Terms of Use — Final`, and the three finalized Service Schedules (including the 7-day Digital Lab unconverted quote deletion \+ email notice, and the 6-year minimal business record).  
5. **Sensitive fields & under-18s:** Confirm classification of CV personal details (e.g., state of origin/LGA) and verify our parental-consent workflow.  
6. **Staff working copies & audit logs:** Confirm adequacy of local folder/encryption/deletion-task rules, and recommended retention period for the append-only staff audit log.  
7. **Breach notification:** Confirm internal timeline and template for NDPC / data-subject notification.  
8. **Research Desk positioning:** Confirm public wording (*guided research, no ghostwriting*) aligns with Nigerian institutional policies.

# **9\. Key questions for the Accountant**

1. **Tax treatment & filings:** Ongoing tax obligations for service income received by manual bank transfer under **OLUTECH DIGITALHUB ENTERPRISES (BN 10065354\)**.  
2. **Record retention:** Confirm whether **6 years** for payment, minimal business, and consent records satisfies Nigerian tax/accounting rules.  
3. **Dedicated business account:** Confirm account setup requirements and reconciliation workflow (manual transfers now; Paystack later).  
4. **Refunds, USD costs & unclaimed underpayments:** Accounting treatment for refunds, USD-denominated portal/tool costs billed against naira pricing, and unclaimed customer underpayments held after 3 days.  
5. **VAT & small-company thresholds:** Confirm VAT applicability and invoicing format as revenue scales.  
6. **Promotional pricing:** Confirm evidence needed to support reference-price (strikethrough) comparisons under Nigerian consumer-protection rules.

