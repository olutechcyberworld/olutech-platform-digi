# 0029: New layout for the Services screens

**What it does.** Input boxes now show (they used a style that did not exist). The list has counts, search, a status filter, one row per service with a Manage panel, and "Add new service". The editor has collapsible question cards, one-click buttons to add each field type, and Save at the top. No database change.

**Steps.** `git apply 0029-builder-screens.patch` (after 0028), then `rm -rf .next`, `npm run check`, `npm run dev`.

**Tests.** Add each field type from the side panel, open its card, edit, save, move and delete. Check the list on a phone width.

**Not yet.** Drag and drop; a preview that looks exactly like the customer's form.
