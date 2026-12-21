# Guide for patch 0016: the cafe as one site

*Applies after patch 0015 (commit `21432bb`, tagged `pre-separation-2026-12-19`). Read only this file. About 30 minutes, most of it the visual checks in T1 to T4. This patch makes no database change, so there is nothing to run in the SQL editor.*

## 1. What this patch does

The cafe is now a platform of its own, and this repository is only the cafe. Research and the lab are separate platforms with their own repositories, projects and staff (`docs/ARCHITECTURE.md`, amendment A25).

For visitors and customers: the cafe's page is the home page at `/`. The old address `/cafe` forwards permanently to `/`. There is no research page any more (`/research` now shows the "Are you lost?" page). The header has one link, "What we do", which goes to the services section of the home page. The 404 page, the account page and the sidebar no longer mention doors, and the "New request" link and the empty-account button go to the same section.

For the code: the host routing of patch 0015 is gone, so the site no longer looks at the host name. The setting `NEXT_PUBLIC_ROOT_DOMAIN` is gone, and the site's single address is `NEXT_PUBLIC_SITE_URL`. The old two-door home page and its animated example request (`HeroTicket`) are removed. The application no longer reads `services.door` anywhere, which is what lets patch 0017 drop that column.

What does not change yet: the staff Team page and the staff functions still carry a door. Patch 0017 removes the door model from the database and from the Team page together. Until then the Team form still offers the two doors, and you can ignore the research ones.

## 2. What you need to decide

| Question | Claude's proposed answer | Why |
|---|---|---|
| Is it right that the old home page with the animated example request (the "queue ticket") is gone? | Yes, proposed. The cafe's own page is now the home page, and it has its own hero panel. | You said the cafe page becomes the home page. The animated example belonged to the two-door page. It is in the tag if you want it back, and it can be placed on the cafe page later. |
| Should `NEXT_PUBLIC_ROOT_DOMAIN` be deleted from your own `.env.local`? | Yes, if the line is there. | It is ignored now, so leaving it does no harm, but a setting that does nothing is confusing. |
| The header link and the page address | "What we do", pointing to `/#what`. | A header with no link at all looked bare, and one link is all the cafe needs. Say if you prefer a different word. |

A reply of "agreed" accepts all three.

## 3. Steps

1. From the project folder, make sure you are on `main` with nothing uncommitted, then run `git apply 0016-single-site-cafe.patch`. You will see no output when it worked. Run `git status` and you will see changed files, a few deleted ones (the research page, the old home components) and new ones (`docs/ARCHITECTURE.md`, `src/components/cafe-site.tsx`, `src/components/cafe-art.tsx`, `tests/proxy.test.ts`, this guide).
2. Run `npm run check`. You will see the checks pass. The test count falls because the research and host routing tests are gone.
3. Run `npm run dev`. Open `http://localhost:3000`.
4. If your `.env.local` has a line `NEXT_PUBLIC_ROOT_DOMAIN=`, delete that line.

## 4. Tests to carry out

**T1. The home page is the cafe.** Do: open `/`. Expect: the cafe's page with the headline "The cyber cafe counter, on your phone.", and no mention of research or of two doors. The hero shows the green band with the "People bring us" card.

**T2. The old address forwards.** Do: open `/cafe`. Expect: the address bar changes to `/` and you see the same page.

**T3. Research is gone.** Do: open `/research`. Expect: the "Are you lost?" page with a single "Go to the home page" button and no door buttons.

**T4. The links.** Do: click "What we do" in the header from the home page, then from `/signin`. Expect: you land on the "What we do" section of the home page both times. Sign in with your test customer account. Do: from the account page, click "New request" (or the empty-account button). Expect: the same section.

**T5. The test-only services page.** Do: signed in as the test customer, open `/services`. Expect: one card titled "Olutech Digital Cafe" listing the CV service, marked "not open yet". Signed out, `/services` sends you to `/`.

**T6. Staff still works.** Do: sign in to the staff area as before and open the Team page. Expect: it works exactly as it did. It still shows doors, which patch 0017 removes.

## 5. If something fails

For `git apply`, send the exact words printed and the output of `git status`. For `npm run check`, send the name of the failing test and the few lines under it. For a page in T1 to T6, send the test number, what you saw instead, and a screenshot. Never send a key or the contents of `.env.local`.

## 6. Decisions recorded

*Settled (19 December 2026).* The work is split into two patches: this one, with no database change, and 0017, which drops `services.door` and removes the door model. `/cafe` redirects permanently to `/`. The shared-domain setting is removed.

*Assumed, to confirm.* The cafe will be served at `cafe.olutechworld.com`. This repository's setup notes and the Supabase and Google sign-in settings still assume `digitalhub.olutechworld.com`. The deployment guide is rewritten for the new address after patch 0017. The header link text and the removal of the animated example request, as in section 2.

*Not done, and why.* The door model in the database and on the Team page, because removing it needs the migration of patch 0017 and the application must stop reading the column first. The shared kit and the brand package, which are extracted after 0017. The adoptions from the lab repository (Handover 5, B6) need a gap check against this repository's current code first, and are not part of this patch.

## 7. What to do next

Apply this patch, carry out T1 to T6, commit and push. Then reply with the results (exact words if anything failed). Patch 0017 follows: it removes the door model from the database and the Team page, and it has its own guide, including the one SQL file you will run in the Supabase SQL editor.
