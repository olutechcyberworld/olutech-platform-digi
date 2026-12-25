# 0039: Sign-in page, wider layout, phone testing

Apply after 0038. No database change.

## Steps
1. `git apply 0039-sign-in-and-width.patch`
2. To develop: `rm -rf .next`, `npm run check`, `npm run dev`
3. To run the production version: `npm run build`, then `npm start`. `npm start` shows the last build only.

## Tests
1. `/` and `/signin` on a wide screen, a laptop and a phone, in light and dark.
2. On the phone, open the network address `npm run dev` prints, then press the light and dark button. Restart the dev server if your Wi-Fi address changes.
3. Google sign-in still works.

## If something fails
Send the exact error text and a screenshot.

## Next
Commit and push.
