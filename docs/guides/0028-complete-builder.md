# 0028: The rest of the form builder

**What it does.** Move questions up, down and between sections; add, rename, reorder and remove sections; change an existing question's answer type, choices, help text, privacy and upload limits. "Whole number" now refuses decimals.

**Steps.** `git apply 0028-complete-builder.patch` (after 0027), run `20261227000100_draft_help_text.sql` in the Supabase SQL editor, then `rm -rf .next`, `npm run check`, `npm run dev`.

**Tests.** On a test draft: add a question in a new section, move it, change a list's choices, add help text, and check the customer form. A move button also saves your other changes on the page.

**If something fails.** Send the exact error text or a screenshot.
