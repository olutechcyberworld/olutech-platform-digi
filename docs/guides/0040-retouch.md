# 0040: Retouch of the home and sign-in pages

Apply after 0039. No database change.

## Steps
1. `git apply 0040-retouch.patch`
2. Delete `public/brand/google-g.svg` (the mark is now `google-g.png`).
3. Stop `npm run dev`, then `rm -rf .next`, `npm run check`, `npm run dev`

## Tests
1. `/` on a wide screen: logo at the far left, menu at the far right, ticket top right.
2. `/signin` on a laptop and a phone, in light and dark. The Google mark shows in colour.

## If something fails
Send a screenshot and the exact error text.

## Next
Commit and push.
