# Guide for patch 0014: UI redesign

*Applies after patch 0013. Read only this file. About 40 minutes.*

## 1. What this patch does

**The structure of every screen has changed, and `DESIGN.md` now records the design.** From this patch on, every screen follows `DESIGN.md`. A person or an agent building a new screen starts there.

**The idea.** The site is a cyber cafe counter that has moved online: you take a ticket (a reference), pay at the counter (a bank transfer), collect your documents (an email). The look is built from the Olutech logo (its green, its slab lettering, the dots of the mark as the steps of a request) and from things a counter has: tickets, receipts, a stamp.

**For customers**
- **Home page.** A deep green hero with an *example request that plays through its four steps* (a PAID stamp lands when payment is confirmed; it can be paused and replayed). Then the two doors as two distinct tiles, a numbered line that draws itself as you scroll, "what to expect" on deep green, six common questions, and a closing band.
- **Signed-in area.** It is now an app: a sidebar on a laptop, a bottom tab bar on a phone. "Your requests" groups requests by what they need from you (needs you, in progress, finished), with a progress bar on each.
- **A request.** A progress line across the top, the step to take now first (with copy buttons for the amount, the account number and the payment reference), and a receipt beside it.
- **The request form.** Numbered section cards with ticks, a sticky progress list and a live receipt on a laptop, and a sticky total bar with "Go to review" on a phone.
- **Sign-in.** A split screen: a brand panel and the form.
- **The header** shows "Your account" instead of "Sign in" once a sign-in cookie is present.

**For staff.** A deep green console: sidebar with the current page marked, and a home that leads with the four numbers that need action and the payments waiting longest.

**Loading and motion.** Every screen that waits for data shows its frame at once and a shimmering skeleton in the shape of the page. Buttons show a turning ring while they work; links show one while the next page loads. Motion is listed in `DESIGN.md`, section 8, and stops for people who ask their device for reduced motion.

**Behind it.** One set of colour, type, spacing and motion values (`src/app/globals.css`); shared components (`src/components/`); two self-hosted fonts; `src/proxy.ts` skips the logo files and icons; 21 new tests, including five that enforce the design rules for future work.

## 2. What you need to decide

None of these blocks the tests. A reply of "agreed" accepts them all.

| # | Question | My proposal | Why |
| --- | --- | --- | --- |
| D1 | Which green is the brand green? | `#01A130`, the colour in `OLUTECH_symbol_only.png`. | The two logo files differ: the symbol file is `#01A130`; the full-logo file is a darker `#048938`. I recoloured the full logo to match. |
| D2 | The full logo's file | Use the cleaned copy (372 x 296 px). | The file supplied has the grey and white checkerboard painted into it. I recovered the transparency. If you have the original artwork, export it at 2x and replace the file. |
| D3 | The tagline | "Where Technology Meets Possibility" in the footer and on the sign-in panel. | Approved by the owner. |
| D4 | New public wording | The home page steps, "what to expect", and the six questions (`home` in `en.ts`). | Each sentence restates something the screens already say. As in 0013 (D10), the adviser should confirm public wording before launch. |
| D5 | The "Will you write my research for me?" answer | "No. For research support we guide the structure, the method and the checking. The work stays yours." | It is the wording of the research door already. Remove the question if you would rather not raise it. |
| D6 | The header's "Your account" | A hint from the sign-in cookie, so the public pages stay fast and cacheable. | The account page still checks the session itself; a stale cookie only sends the visitor to sign in. |
| D7 | Fonts | Bitter (headings) and Hanken Grotesk (text), about 69 KB for the Latin part. | Self-hosted, so no data leaves the site. |

## 3. Steps

1. In the repository folder: `git apply 0014-ui-redesign.patch`. Expect no output.
2. Put the four logo files where the last table in this guide says. A patch cannot carry images.
3. Install the two font packages: `npm install`. Expect it to finish without errors and `package-lock.json` not to change.
4. Run `npm run check`. Expect all tests to pass (the patch adds 21).
5. Start the site: `npm run dev`, then open `http://localhost:3000`.

## 4. Tests to carry out

- **T1.** Open the home page at 375 px wide. *Expect:* the logo and **Sign in** on one line, the two door links below, the headline, then a ticket. Nothing scrolls sideways.
- **T2.** Watch the ticket on the home page for ten seconds. *Expect:* it moves from **Awaiting payment confirmation** to **Preparing your documents** (a **PAID** stamp lands), then **Delivered**, then **Completed**. Press **Pause the example**: it stops. Press **Replay the example** at the end: it starts again.
- **T3.** Turn on "reduce motion" in your device settings and reload. *Expect:* the ticket does not move by itself; **Show the next step** moves it one step per press. No stamp animation.
- **T4.** Scroll down the home page. *Expect:* the line between the four numbered steps draws as it comes into view; the questions open and close with the keyboard (Tab, then Enter).
- **T5.** Switch your device to dark mode and reload. *Expect:* a dark page, readable text, the deep green bands unchanged.
- **T6.** Press Tab once on any page. *Expect:* **Skip to the content** appears at the top left.
- **T7.** Sign in and open **Your requests**. *Expect:* a sidebar (a tab bar on a phone), requests grouped by what they need, a four-bar progress on each row.
- **T8.** Open a request waiting for payment. *Expect:* a progress line, **Pay by bank transfer** first with **Copy amount**, **Copy number** and **Copy reference** buttons (each says **Copied** for two seconds), and a receipt on the right.
- **T9.** Open any service and start a request. *Expect:* numbered sections that tick when you fill them in, a progress list and a receipt on the right (a total bar at the bottom on a phone, with **Go to review**).
- **T10.** In your browser's developer tools, set the network to "Slow 3G" and open **Your requests**. *Expect:* the sidebar at once and grey shimmering shapes where the requests will appear, then the real list.
- **T11.** Open the staff area. *Expect:* a dark green sidebar, four number tiles, the payments waiting longest, the current page marked in the sidebar.

## 5. If something fails

- `git apply` prints an error: send the exact words and the output of `git log --oneline -3`. The patch is built on the repository after patch 0013.
- No logo, or no tab icon: check step 2. Send the output of `ls public/brand src/app`.
- Text is in a plain system font: run `npm install` again, then restart `npm run dev`.
- Anything looks wrong: send a screenshot, the page address, and the width of the window.

## 6. Decisions recorded

*Settled:* the doors, forms, prices, payments, workflow and wording of the existing screens are unchanged. The proxy skips `/brand/`, `/icon.png` and `/apple-icon.png`. The design is `DESIGN.md`.

*Assumed, to confirm:* D1 to D7.

*Not done and why:* the Yoruba, Hausa and Pidgin texts wait for phase 6; type and layout leave room for longer words. The staff screens other than the home keep their existing content and now sit in the new console frame with the new tables, badges and skeletons; they were not rearranged, because they were not part of the approved direction.

## Files to put in place (delivered separately)

| File | Goes to |
| --- | --- |
| `olutech-symbol.png` | `public/brand/olutech-symbol.png` |
| `olutech-logo.png` | `public/brand/olutech-logo.png` |
| `icon.png` | `src/app/icon.png` |
| `apple-icon.png` | `src/app/apple-icon.png` |
