# 0033: Home page and service list

Rebuilds `/` and `/services`. Services, categories and prices are read from the database, so only published services are public. No database change.

## Steps
1. Commit 0032 first.
2. `git apply 0033-home-and-services.patch`
3. `rm -rf .next`, `npm run check`, then `npm run dev`

## Tests
1. `/` shows the new headline, search and, with nothing published, "Services will be listed here."
2. `/services` is now public. A test account also sees drafts below the list.
3. After publishing a service: it appears with its category and price on both pages; search and category filters find it.
4. Repeat on a phone-width window.

## If something fails
Send the exact error text and a screenshot.

## Decision recorded
The home page now lists open services. This replaces the earlier rule that it says nothing about which are open.

## Next
Commit and push. Patch 0034 rebuilds the service page.
