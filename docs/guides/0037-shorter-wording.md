# 0037: Shorter wording on customer screens

Rewrites 46 long messages on sign-in, the request form, payment, delivery and refund screens. No database change.

## Steps
1. Apply and commit 0035 and 0036 first.
2. `git apply 0037-shorter-wording.patch`
3. `rm -rf .next`, `npm run check`, then `npm run dev`

## Tests
Make one test request from start to delivery and read each message. Note any that lost a meaning you need.

## If something fails
Send the exact error text.

## Next
Commit and push. Then send phone screenshots of the request form, the request page and your account page. The secure link button and form page follow as a later patch.
