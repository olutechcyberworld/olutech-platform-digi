# 0034: Service page, light/dark button, phone header

No database change.

## Steps
1. Commit 0033 first.
2. `git apply 0034-service-page-and-theme.patch`
3. `rm -rf .next`, `npm run check`, then `npm run dev`

## Tests
1. The half-filled circle in the header switches light and dark, and the choice survives a reload.
2. On a phone width, logo, Services, the button and Sign in share one row.
3. Open a service: the price comes first on a phone, uploads needed are listed under "Have these ready", and Start opens the form.
4. The footer logo is small.

## If something fails
Send the exact error text and a screenshot.

## Next
Commit and push. Next is the secure link and parental consent.
