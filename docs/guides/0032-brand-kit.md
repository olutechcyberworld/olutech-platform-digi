# 0032: Brand kit

Renames the platform to Olutech e-Services Desk and replaces the raster symbol with a vector one. No database change.

## Steps
1. `git apply 0032-brand-kit.patch`
2. `rm -rf .next` then `npm run check`
3. In `.env.local`, change the name in `EMAIL_FROM` to `Olutech e-Services Desk <...>`, keeping your address.
4. `npm run dev`

## Test
The header, browser tab, sign-in page and a test email from the Team page show the new name and mark.

## If something fails
Send the exact error text.

## Next
Commit and push. Patch 0033 rebuilds the home page, service list and service page.
