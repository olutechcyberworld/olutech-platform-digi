# 0041: Home page layout restored, ticket moved right

Apply after 0040. No database change. The sign-in page is unchanged.

## Steps
1. `git apply 0041-home-ticket.patch`
2. Stop `npm run dev`, then `rm -rf .next`, `npm run check`, `npm run dev`

## Tests
1. `/` on a laptop and a wide screen: centred layout as first built, ticket further right and fully on screen.
2. `/` on a phone: unchanged.

## If something fails
Send a screenshot.

## Next
Commit and push.
