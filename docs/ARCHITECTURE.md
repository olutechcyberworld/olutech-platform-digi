# Architecture decision record: three separate platforms

*Olutech DigitalHub. Written for patch 0016, from the decisions the owner settled on 18 and 19 December 2026 (recorded in Session Handover 5, Part B). This file is the decision record for this repository. Where it differs from Section 2 of the Consolidated Design Specification or decision D2, this file wins.*

## 1. The invariant

Each service must be able to develop without affecting the others. Every later choice is tested against that sentence. A change to the cafe must never require a change to research or to the lab, and an outage, a bad release or a billing problem in one must not stop another.

The dependency rule that follows is that nothing is shared at run time. A platform does not call another platform, does not read another platform's database and does not accept another platform's sign-in. If a call between platforms is ever needed, it is a signed and versioned API, never access to a database.

## 2. The three platforms

| Platform | Official name | Address | Repository | Supabase project |
|---|---|---|---|---|
| The cafe | Olutech Digital Cafe | `cafe.olutechworld.com` | `olutechcyberworld/olutech-platform-digi` (this one) | "Olutech Cyberworld DigitalHub" |
| Research | Olutech Digital Research Desk | `research.olutechworld.com` | created separately, in its own session, from the tag below | its own new project, on the owner's second Supabase account |
| The lab | Olutech Digital Lab | `lab.olutechworld.com` | `olutechcyberworld/olutech-platform` | its own project (named "embedded and iot platform" in the dashboard), in the same account as the cafe |

Each platform has its own deployment, its own staff, its own sign-in and its own customers. A person who later needs a second service gets a second profile there, by signing in with Google once more.

The master landing page (`olutechcyberworld/olutech-landing-page`, at `olutechworld.com`) only links or redirects to the three platforms and stores nothing. It may offer a launcher that asks which service the person wants and sends them to that service's own sign-in. It makes no decision about who may see what.

### Why there is no central interface in front of the platforms

A central interface that decided who may see what was considered and not adopted. Authentication (who someone is) and authorisation (what they may do) were kept apart. If one interface made every decision, a fault in it would stop all three platforms, which breaks the invariant. A redirect is also not a security boundary, so each platform would still need its own check. Each platform therefore decides for itself.

## 3. What this supersedes

- Section 2 of the specification (one gateway, one sign-in) and decision D2 (one shared core of identity, ticket record, payments, documents, notifications, audit log and admin console, with doors as services behind it).
- The door model of patch 0013 (staff assigned by door, a door check in every staff function). Patch 0017 removed it from the database and the Team page. Staff roles remain (admin, operator, reviewer), and an operator is limited by ownership alone.
- The host routing of patch 0015, which patch 0016 removes. The cafe is served whole at its own address.
- Door 3 no longer integrates through the shared ticket record. Any future combined reporting uses exports of non-personal business records only.
- D1 holds as a product plan (three services). D3 to D16 are unchanged unless this file says so.

## 4. The shared kit (not built yet)

A private, versioned package with two halves. Each platform pins a version and upgrades when it chooses. It is extracted after patch 0017, and it starts small.

**Code half.** Mechanisms only, never policy: the email port, environment checking (a blank setting counts as unset), the staff guard and session rules, the job-runner contract, upload validation, and an outbound-API port with a per-service allowlist and logging. The kit depends on no service and no service depends on another. A test inside each service forbids code from reaching around the kit's boundary. It begins with the email port, the job-runner contract and the staff guard, and grows only when a second service needs a piece. The delivery mechanism (for example a private repository pinned by tag) is chosen when the kit is first extracted.

**Database half.** Versioned engine migrations (staff sessions, purge, payment rules and similar), which each project applies and records in its own migration log at its own pace. Rule: an engine migration may never reference a service-specific table. Without this half, a security fix in SQL would reach only the project it was written in.

**Retention stays in each service.** The kit supplies the purge mechanism. Each service owns its data lifetimes and its own promises. Every outbound call to a third-party API goes through the port, is logged, and falls under that service's retention rules.

## 5. The brand package (not built yet)

A customer should meet one consistent brand across the three platforms even though they run separately. The mechanism is a shared contract, not a shared runtime: a small package, versioned on its own and kept beside the kit, holding the names and the legal line, the logo files, the colour and type tokens, the tone and claims rules, the footer and policy wording and the contact details. Each platform pins a version and upgrades on its own release, and each repository carries a test that fails if its brand strings differ from the package.

The drift is already visible. The lab's runbook calls its service "Olutech Digital Lab, a service of Olutech DigitalHub", this repository's code still carries the older name `Olutech Cyberworld DigitalHub` (the registered public name is OLUTECH DIGITALHUB, registered as OLUTECH DIGITALHUB ENTERPRISES), and the lab loads six font families that should be compared with `DESIGN.md`. The owner has deferred the rename. In this repository the brand name is one string (`brand` in `src/lib/i18n/en.ts`) plus the logo.

## 6. Staff

Staff are separate per platform, created and managed by that platform's admin, with this repository's protections: the second step, a live session row and the server's proof header. The staff guard takes its identity source as a replaceable part, so that a shared directory can be added later without rewriting it.

A shared staff directory is not built. It is reconsidered when the first person needs to work in two platforms, or at the first staff departure, because offboarding then means deactivating the person in each platform. Until then an offboarding checklist covers the gap: on a departure, an admin of each platform deactivates the person there.

## 7. Hosting and Supabase

Each platform is deployed separately. That does not require a different vendor for each. The cafe is planned for Cloudflare Workers but has never run live. The lab is on Netlify, for reasons in its own runbook (a native image library, and a Node proxy the Workers adapter lists as not yet supported). Research hosting is decided after the cafe's Cloudflare trial, because the lab and the cafe reached opposite conclusions about the same Node proxy limitation. The Cloudflare free plan has five cron triggers for the whole account, and the cafe uses two.

Supabase: one project per platform. The cafe and the lab share one account and one subscription. Research is on the owner's second Supabase account. The reasoning is that a billing lapse, a plan change or an account-level incident on one account then cannot reach the other. The cost of this is that the cafe and the lab still share a single point of failure at account level, so the one subscription needs watching. The cost of the second account has not been confirmed on Supabase's own pricing page. Supabase plans belong to an account and cannot be mixed inside one, and the live cafe project holds no customers yet.

## 8. The exit plan from Supabase

A migration to self-run infrastructure is possible. It is a safeguard and not a recommendation: a one-person team usually pays more in backups, patching and uptime than in the subscription. Three rules keep it cheap:

1. All data access stays behind the existing adapters.
2. Migrations stay plain, versioned SQL.
3. A restore into a self-hosted Postgres is rehearsed once before launch, while no customer data exists.

A real migration means a full dump and restore, a separate copy of stored files (backups do not include them), migrating the sign-in records, comparing row counts and the stored checksums, running the old system until the new one is verified, then switching DNS. The sensitive answers and the refund details are encrypted by our own server with keys we hold, so they move unchanged. The risk is the application's assumptions and not the data: it calls database functions through Supabase's data API, reads the second-step and session claims from the sign-in token, and uses Supabase Auth and Storage. Whether Supabase's self-hosting is a practical target has not been verified. Check its own documentation first.

## 9. Outbound calls and outside facts

Every call to a third-party API goes through one port, is logged, and is covered by the calling service's retention rules. Facts about outside providers (free-plan limits, prices, where a provider processes data) come from the providers' own pages and are re-verified before they are relied on. Where the processing location of a provider is unchecked (the email provider, for example), it is a transfer question for the data protection adviser.

## 10. The tag, and the handoffs

Patch 0015 was tagged before anything was removed: `pre-separation-2026-12-19`, an annotated tag on commit `21432bb`. It holds the research page and copy and the door model exactly as they were. The research platform's repository is created from that tag in its own session. As far as is known, GitHub does not let a repository be forked into the account that already owns it, so the copy is normally made by creating an empty repository and pushing the history into it. Confirm that on GitHub's documentation. Research gets a new, empty Supabase project, so it need not replay this repository's migrations: it starts from a clean baseline of the engine tables without the cafe's seeds and adds its own migrations with its own numbering. Research services are rows of configuration (decision D5), so its own tables are expected to be few.

The lab is handled in its own session. Its adoptions from this repository (bot protection, stricter origin and image handling, short-lived file links, forged-request tests) are recorded in Session Handover 5, B6 as candidates for this repository's own gap check, and they are not part of this record.

## 11. Patch order

| Patch | What it does |
|---|---|
| 0016 | The cafe becomes the whole site at its own address. The research door, the host routing and the shared-domain setting are removed. No database change. This file and amendment A25. |
| 0017 | Done. The door model is removed by a forward migration: the door columns, the door-based staff roles and the door check in the staff functions. `services.door` is dropped, with the four views that depend on it recreated. The Team page keeps roles only. |
| later | The deployment guide is rewritten for `cafe.olutechworld.com`. Then the kit and the brand package are extracted. |
