# 0031: Categories

**What it does.** "Manage categories" on the Services page adds, renames and deletes categories (a category holding services cannot be deleted). Each service can be moved from its Manage panel.

**Steps.** `git apply 0031-categories.patch` (after 0030), run `20261228000100_admin_categories.sql` in the Supabase SQL editor, then `rm -rf .next`, `npm run check`, `npm run dev`.

**Test.** Add a category, create a service in it, move a service, try to delete a category that is in use.

**If something fails.** Send the exact error text.
