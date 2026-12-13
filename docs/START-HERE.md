# Olutech Cyberworld DigitalHub: start here

*This file does not change from patch to patch. Read it once. Each patch brings its own guide, and that guide is the only file you read for that patch.*

## How a patch reaches you

Claude designs, writes and tests the code. You apply it, run it on your own computer, test it, and tell Claude what happened. Claude never writes to your live database and never handles your keys.

Every patch arrives as two things: a patch file (for example `0013-staff-doors-landing-email.patch`) and a guide with the same number in `docs/guides/` (for example `docs/guides/0013-staff-doors-landing-email.md`). The patch includes its guide, so after you apply the patch the guide is in your repository. It is also delivered on its own.

**Read only the guide of the patch you are applying.** Older guides are finished and are not updated. This file, and the guides you have already completed, never need to be read again.

## What every guide contains

Every guide has the same parts, in this order, so you always know where to look.

1. *What this patch does*, in plain words.
2. *What you need to decide*, with Claude's proposed answer for each, so you can reply with corrections only.
3. *Steps*, in order: apply the patch, run the database file (if there is one), change settings (if any), and anything to set up outside the code.
4. *Tests to carry out*: numbered, each with what to do and what you should see.
5. *If something fails*: exactly what to send back.
6. *Decisions recorded*: what was settled, and what was assumed and still needs your confirmation.

## What stays the same for every patch

**Applying.** From the project folder, check `git status` is clean, then `git apply <patch file>`, then `npm install`, then `npm run check`. If a patch is refused, stop and send the message. Do not force it. Commit afterwards with `git add -A` and `git commit`, after confirming that `git status` lists no file whose name starts with `.env` other than `.env.example` (the blank template, which patches may change). Your real settings file `.env.local` must never appear.

**The checks.** `npm run check` (type-check, lint and the unit tests) must end without errors. `npm run build` and `npm run check:leak` (confirms no secret appears in the browser code) are run when a guide asks. `npm run test:sql` runs the database tests, and needs a throwaway local Postgres: Claude runs it, and you do not have to.

**The database.** Every database change is a file in `supabase/migrations`. You run it by pasting the file into the Supabase SQL editor. Files are safe to run twice and are listed in the table `applied_migrations`. The guide for a patch names the file to run and gives the check to confirm it ran.

**Keys.** Keys and secrets live in `.env.local` on your computer and, later, in Cloudflare. How to make each one is in `docs/KEYS.md`. Never paste a key into a chat, a file in the repository, or a setting whose name starts with `NEXT_PUBLIC_`. When something fails, send the exact words of the error, never a key.

**One Supabase project.** Your computer and the live site use the same Supabase project, treated as production. Test accounts and test requests are flagged as tests and removed before launch with `supabase/ops/purge_test_data.sql`. The folder `supabase/ops` stays on your computer on purpose.

**Nothing is deployed** until a guide says so.

## Where things are

| You want | File |
| --- | --- |
| The next thing to do | the newest file in `docs/guides/` |
| How to make or change a key | `docs/KEYS.md` |
| What the platform does with data and money, for the advisers | `docs/ADVISER.md` |
| Every settled decision and assumption | `docs/SPEC-AMENDMENTS.md` (being consolidated) and the *Decisions recorded* part of each guide |
| What is still open | `docs/OPEN-ITEMS-STATUS.md` |
| The parts of the old start-here guide that you already completed | `docs/guides/archive/PARTS-1-TO-4F.md` |
| The deployment guide (not yet current) | `docs/guides/DEPLOY-TRIAL.md` |
| The full design | `Digital_Hub_Platform_Consolidated_Design_Specification.md` in the project knowledge |

Older notes (`SETUP.md`, `CHANGELOG.md`, `ADVISER-BRIEF.md`, the phase notes) are left as they are for now. Where one of them disagrees with a newer guide, the newer guide wins.
