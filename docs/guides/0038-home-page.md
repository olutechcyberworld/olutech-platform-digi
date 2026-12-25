# 0038: New home page

Your design, with a larger welcome line, a bolder subheading and the original symbol. No database change.

## Steps
1. `git apply 0038-home-page.patch`
2. `rm -rf .next`, `npm run check`, then `npm run dev`

## Tests
1. `/` on a laptop and a phone, in light and dark.
2. Search, a "Common requests" button and the ticket's Pause button work.
3. Only published services and their real prices appear.

## If something fails
Send the exact error text and a screenshot.

## Next
Commit and push. The sign-in page follows.
