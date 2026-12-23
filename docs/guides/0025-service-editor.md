# 0025: Edit and create services

**What it does.** On the Services page an admin can edit a draft's name, scope, deletion notice and questions, start a new version of a published service, or create a new service from an existing one.

**Steps.** `git apply 0025-service-editor.patch` (after 0024), run `20261224000100_admin_drafts.sql` in the Supabase SQL editor, then `rm -rf .next`, `npm run check`, `npm run dev`.

**Tests.** Create "Test service" from NERD. Add a question, rename one, remove one, save, and check the preview. It stays a draft until you publish it.

**If something fails.** Send the exact error text or a screenshot.

**Not yet.** Express; drop-down questions; changing which charges a new service has (a copy keeps the same price lines); moving or reordering questions.
