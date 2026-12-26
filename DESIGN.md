# Design system: Olutech Cyberworld DigitalHub

**This is the approved design.** Every screen, present and future, follows it. An agent or developer who builds a screen reads this file first, builds from the pieces named here, and does not invent a second look. If a screen needs something this file does not cover, add it here (and to `src/app/globals.css`) before using it, and ask the owner to approve the addition.

Three tests keep the rules honest: `tests/design-tokens.test.ts` (colours and their contrast), `tests/ui-conventions.test.ts` (loading states, no raw colours, the home page's claims) and `tests/status-and-track.test.ts` (statuses and progress).

## 1. The idea: the counter ticket

The site is a cyber cafe counter that has moved online. You take a ticket (a reference), you pay at the counter (a bank transfer), you collect your documents (an email). So the interface borrows the things a counter has: perforated tickets and receipts, a stamp when something is done, monospace figures on a receipt, dashed rules. The progress line borrows the logo: nodes joined by a line, like the dots of the mark.

The audience is students and working professionals in Nigeria, mostly on a phone, often on a slow or costly connection, handing over documents and money to a business they must be able to trust. So the interface is legible, calm and honest about what happens next. It is bold in exactly two places: the deep green bands, and the request ticket.

## 2. Brand

The logo is a flat green ring with a "T" and two node dots, and an extra-bold slab wordmark. Brand green is `#01a130`.

- `public/brand/olutech-symbol.png`: the symbol alone (headers, sidebars, "opening soon").
- `public/brand/olutech-logo.png`: the full logo (footer, sign-in). Use it at 110 px wide or more.
- `src/app/icon.png`, `src/app/apple-icon.png`: browser tab and home-screen icons.
- `<BrandMark>` and `<BrandLogo>` (`src/components/brand-mark.tsx`) place them. `<BrandArc>` (`brand-arc.tsx`) is the large open ring with a dot that sits behind hero and closing bands. It takes its colour from `currentColor` and is never a substitute for the logo.
- The tagline "Where Technology Meets Possibility" is `tagline` in `src/lib/i18n/en.ts`; it appears in the footer and on the sign-in panel.
- Brand green is for marks, fills and large shapes. It is 3.4:1 on white, so it is never body text.

## 3. Colour

Light is the default; the dark scheme follows the device. Colours are custom properties in `globals.css`, reached through Tailwind names (`bg-paper`, `text-muted`, `border-edge`, `bg-forest`). **No page writes a colour of its own.**

| Token | Light | Dark | Role |
| --- | --- | --- | --- |
| `paper` | `#f4f7f3` | `#0b1610` | The page. A white with a trace of green. |
| `surface` | `#ffffff` | `#12231a` | Cards, fields, the app header. |
| `wash` | `#ebf1ea` | `#182c20` | Hover, table rows, quiet panels. |
| `mint` | `#e3f3e7` | `#163a25` | A soft green panel (the active nav item, the panel chips). |
| `ink` | `#0f2418` | `#e6efe8` | Text. A deep green-black. |
| `muted` | `#4b5e52` | `#9cb0a1` | Secondary text. 5:1 or more on every surface. |
| `line` | `#d5ded4` | `#223a2b` | Dividers and card borders. Decoration only. |
| `edge` | `#76897b` | `#5f7a68` | Borders of controls. 3.4:1 or more. |
| `signal` | `#0a7a2c` | `#3dd070` | The primary button, links in the accent role, checkmarks. |
| `leaf` | `#01a130` | same | The logo green: notice stripes, brand marks. Never text. |
| `forest`, `forest-2` | `#0b2e1b`, `#12402a` | same | The deep green: footer, staff sidebar. Always the same, in both schemes. |
| `on-forest`, `on-forest-muted` | `#eaf5ec`, `#a9c9b3` | same | Text on `forest`. |
| `bright`, `on-bright` | `#3dd070`, `#04200e` | same | The primary button on `forest`, and the closing band. |
| `sun` | `#f2b01e` | same | The one accent: "you are here" on a progress line, the stamp's partner, a warning. A filled shape beside a word. Never text, never a lone border. |
| `danger` | `#b42318` | `#ff8f85` | Errors, a failed status. |
| `focus` | `#0f2418` | `#f2b01e` | The 3 px focus ring. |

Meaning is never carried by colour alone. A status is a word plus a mark whose shape changes (filled circle, ring, diamond, square). A message's stripe is backed by its words.

## 4. Type

- **Headings: Bitter** (variable), a screen slab serif that echoes the wordmark. Classes: `.h-hero` (40 to 68 px), `.h-section` (28 to 40 px), `.page-title` (30 to 40 px), `.section-title` (19 px).
- **Text and controls: Hanken Grotesk** (variable). 16 px at 1.6.
- **References, amounts on a receipt, account numbers: the system monospace** (`font-mono`). Only for data that is a code or a figure on a receipt.
- Both fonts are self-hosted (`@fontsource-variable/*`); no font host is contacted. The Latin Extended part loads only when a page uses it (Yoruba, Hausa, phase 6).
- Lines are held to 40 to 65 characters. Headings use `text-wrap: balance`. Figures use `tabular-nums`.

## 5. Space, shape, elevation

- Spacing is Tailwind's 4 px scale. `.wrap` is the page container (72 rem, 20 px side padding on a phone, 32 px from 640 px). `.section-gap` separates bands on the home page (64 to 112 px).
- Two radii: `rounded-control` (10 px: buttons, fields, notices) and `rounded-card` (16 px: containers). Pills (badges, chips) are fully round.
- One shadow, `lift` (`--shadow-lift`), for things that float: the receipt. Everything else is a 1 px `line` border on `surface`.

## 6. Four layouts

Every screen uses one of these. Do not make a fifth.

**A. Public** (`<PageShell>`; `bleed` for the home page). A header (the home hero follows light and dark), a `.wrap` of content, a deep green footer.

```
+--------------------------------------------------------------+
| logo                     What we do          [ Sign in ]      |  (follows light and dark)
|  Headline                         +---- panel card -----+     |
|  body  [primary] [ghost]          |  People bring us    |     |
|  . price  . transfer  . files     |  . CV  . notes ...  |     |
+--------------------------------------------------------------+
|  What we do (ruled rows, one per family of services)          |
|  Where the line is (what we do, what stays with you)  x3      |
|  1 ---- 2 ---- 3 ---- 4   (the line draws as it scrolls in)   |
|  [deep green] what to expect  x3                              |
|  Questions (accordion)                                        |
|  [bright green band] Start with the service you need [button] |
+--------------------------------------------------------------+
```

**B. Flow** (sign-in, request form). Sign-in is a split screen: a deep green brand panel and the form. The request form is one column of numbered section cards, and from 1024 px a sticky column with the progress list and the live receipt; on a phone, a sticky bar with the total and "Go to review".

**C. App** (`<AppShell>`, signed-in customer, in `src/app/account/layout.tsx`). A sidebar at 1024 px and up; on a phone a top bar and a bottom tab bar (Requests, New request, Sign out). Pages inside it start with an `h1` and put their content in the shell's `main`; they do not add a header or footer.

```
+---------+------------------------------------------+
| logo    |  Your requests                [+ New]    |
| Requests|  Needs you (4)   | rows: ref, bars, badge|
| New     |  In progress (1)                         |
| ------- |  Finished (2)                            |
| Ada  [out]                                         |
+---------+------------------------------------------+
```

**D. Console** (`<StaffShell signedIn>`). A deep green sidebar (a bar with a scrolling strip on a phone), always dark in both schemes so staff know they are in the working area. The home screen answers "what needs me now": four number tiles (the ones that need action carry a sun top edge), then the oldest payments waiting, then work. Lists are `.data-table` inside a card.

### Screen inventory

| Screen | Layout | Built from |
| --- | --- | --- |
| `/` | A (bleed) | `CafeSite`: the cafe's home page (see section 14) |
| `/cafe` | none | a permanent redirect to `/`; the cafe used to be one door among several |
| `/services` | A | test accounts only: a card listing every service, those not open marked. Everyone else is redirected to `/` |
| `NotYetOpen` | inside A | the brand message for a service that is not open; used by the service pages |
| `not-found` (any address that does not exist) | A | "Are you lost?" card and a home button. A page, not a redirect |
| `/services/[slug]` | A | scope column + sticky price card |
| `/services/[slug]/request` | A + B | `RequestForm`, `Receipt`, `FormSkeleton` |
| `/signin` | B | split screen, `SignInForm`, `AuthSkeleton` |
| `/account` | C | grouped rows, `MiniProgress`, `StatusBadge`, `AccountSkeleton` |
| `/account/requests/[reference]` | C | `ProgressRail`, action column (`.next-step`), `Receipt`, `CopyButton`, `RequestSkeleton` |
| `/staff/**` | D | `Kpi` tiles, `.data-table`, `TableSkeleton`, `StaffHomeSkeleton` |
| `/terms`, `/privacy` | A | plain text |

## 7. Components

| Name | Use |
| --- | --- |
| `.btn` + `.btn-primary` / `.btn-secondary` / `.btn-bright` / `.btn-ghost-light`, `.btn-sm`, `.press` | Every button and every link that looks like one. `-bright` and `-ghost-light` are for the deep green. One primary per screen where possible. |
| `.field` | Text inputs, selects, textareas. `aria-invalid="true"` gives the error border. |
| `.card` / `.stack-card` | Containers (`stack-card` is the same with no extra utilities). |
| `.notice` | A message. Its `role` sets its stripe: `alert` red, `status` green, `note` amber. |
| `<StatusBadge status|tone>` | A status: word plus mark. Tones in `src/lib/status.ts`. |
| `.chip` | A small label (role, "test"). |
| `.data-table` | Staff tables. |
| `<ProgressRail>` / `<MiniProgress>` | The four steps of a request, full and compact. Steps come from `src/lib/requests/track.ts`. |
| `<Receipt>` | A request as a counter receipt (reference, lines, total). The notched edge is the counter-ticket motif. |
| `<CopyButton>` | Copy one value (account number, reference, amount) and say so. |
| `<Icon name>` | The outline icons in `icons.tsx` (add one there when a screen needs it). Decorative: the word beside it carries the meaning. |
| `<Skeleton>`, `<Spinner>`, `<Loading>` and the page skeletons in `skeletons.tsx` | Every loading state. |
| `<PendingMark>` | Put inside a `Link`: a ring turns while the next page loads. |

## 8. Motion

Motion answers something the person did or the page doing something; it never decorates. All of it stops under `prefers-reduced-motion` (the ticket then waits for a tap on "Show the next step").

| Where | What it does | Why |
| --- | --- | --- |
| Home hero (`.enter`) | Headline, text and buttons rise in, 90 ms apart; the ticket follows | One orchestrated arrival. |
| How it works | The line draws as it scrolls into view (CSS scroll-driven; static where unsupported) | The steps are a sequence. |
| Progress rail | The line fills to the done steps; the current node pings | Where a request is, at a glance. |
| Skeletons | A soft shimmer | Something is on its way. |
| `.btn[aria-busy]`, `<PendingMark>` | A ring turns beside the label | A tap always gets an answer. |
| FAQ | The arrow turns, the answer rises | Opening is a response. |
| Form | The section number becomes a tick; the progress bar fills; the total bumps when it changes | The form notices what you did. |

Timings: 120 ms for colour, 220 to 300 ms for small things, 480 to 640 ms for arrivals. Easing: `--ease-out`; `--ease-spring` for the stamp only. Never animate layout properties on a large area.

## 9. Loading, empty, busy, error

- **Loading.** A screen that waits for data shows its frame at once and a skeleton in the shape of the real content, inside `<Suspense fallback={<XSkeleton />}>`, with a `loading.tsx` on signed-in routes. Never a line of "Loading…" (a test fails). A skeleton is announced once (`role="status"`) and hidden from screen readers block by block.
- **Busy.** A button that is working has `aria-busy` and `disabled`: its label stays, a ring turns, it cannot be pressed twice. A link that takes a moment contains `<PendingMark />` (a ring turns while the next page loads).
- **Empty.** An empty list says what is missing and offers the next action (a primary button), with a small drawing.
- **Error.** `.notice` with `role="alert"`, in words that say what to do. Never colour alone.

## 10. Words

- Plain, short, second person. Say what happens next.
- Every claim on a public screen restates something a screen already says. Do not promise to write the customer's work (guide 0013, D10). Do not invent numbers, testimonials, logos or reviews.
- Statuses are the words in `src/lib/status.ts`; a new status gets a tone there, and a test fails until it does.
- All text is in `src/lib/i18n/en.ts` so Yoruba, Hausa and Pidgin can follow in phase 6. Leave room for words that are 30 percent longer.

## 11. Accessibility

Built in, not measured against a standard the project has not adopted; but every screen is scanned with axe in both schemes and passes.

- Text 5:1 or more; control borders 3.4:1; focus ring 3 px, visible, never removed.
- Targets 44 px high (40 px for `.btn-sm`).
- A skip link first in every layout; `main` has `id="main"`; each page has one `h1`; landmarks are labelled where there are two of a kind.
- Keyboard: every control reachable; the FAQ is native `details`; the example ticket has a pause control and respects reduced motion.
- Mobile first: check at 375 px and at 1440 px, light and dark.

## 12. Rules for an agent building a screen

1. Pick a layout (section 6). Start from a screen in the inventory that is closest.
2. Take every colour, size, radius and shadow from the tokens. If one is missing, add it here first.
3. Use the components in section 7. Do not write a button, field, card, badge or table from raw utilities.
4. Give the screen a skeleton and a `loading.tsx` if it waits for data.
5. Put all text in `en.ts`.
6. Run `npm run check`, then look at the screen at 375 px and 1440 px in both schemes, and with the keyboard.

Do not add: stock photos, gradients as decoration, icons that only decorate, hover effects on cards, uppercase labels, a second primary colour, a fifth layout, or a loading line of text.

## 13. Where things live

`src/app/globals.css` (tokens, classes, keyframes) · `src/components/` (everything in section 7, plus the shells `page-shell`, `app-shell`, `staff-shell`) · `src/lib/status.ts` · `src/lib/requests/track.ts` · `src/lib/i18n/en.ts` · `public/brand/`.

## 14. The cafe site (patch 0015, reshaped in patch 0016)

The cafe's home page markets the cafe only, and says nothing about which of its services are open: a visitor learns that at the service itself (`NotYetOpen`). Every claim restates something the platform already does (section 10). The platform is one cafe at one address. Research and the lab are separate platforms with their own sites (`docs/ARCHITECTURE.md`), so nothing here links to or names them. Rules that came with it:

- **One structure.** `CafeSite` renders the page from `cafeSite` in `en.ts`. A page that needs a different structure must say why here first.
- **Lists of things that each have a sentence of their own are ruled rows, not tiles.** Tiles stay for the staff `Kpi`.
- **The panel card in the hero is `stack-card` with no lift.** `lift` stays reserved for the receipt.
- **No uppercase labels, no numbers that are not a sequence, no icon that only decorates.** The list bullets are the two-pixel dot.
- **No proof that does not exist.** No testimonials, counts, ratings, guarantees, countdowns or "limited" wording. A test fails the build if one appears, or if copy suggests an official standing (authorised, accredited, affiliated).
- **One address.** The site has a single address, `NEXT_PUBLIC_SITE_URL`. The header has one link, to what the cafe does (`/#what`). The old `/cafe` address redirects to `/`.

## 15. Home page (patch 0038, the owner's design)

The owner's design of 24 December 2026 replaces the home page described in sections 6 and 14. It allows, on this page only: full-height sections, scroll reveal, a moving strip, uppercase in that strip, and a typed line. Services, prices and the example ticket come from the database. The header and footer it introduced apply to all public pages and use `public/brand/olutech-symbol.png`.

Patch 0042: the home hero is a framed card (`border-line`, `bg-surface`, 16 px radius) holding the copy and the ticket. This replaces the full-height hero. The frame is up to 92 rem and the services list uses the same frame. A single service fills the row; two or more sit side by side. The welcome line sits on two lines and there are no common-request chips.
