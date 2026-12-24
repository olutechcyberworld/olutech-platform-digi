# 0036: Secure link (database) and phone access

First part of the secure link. It adds nothing you can click yet. It also lets a phone use the development server.

## Steps
1. Apply and commit 0035 first, if you have not.
2. `git apply 0036-intake-link-database.patch`
3. In the Supabase SQL editor, run `supabase/migrations/20261229000100_intake_links.sql`.
4. In `.env.local` add `DEV_ORIGINS=` followed by your computer's network address, for example `DEV_ORIGINS=192.168.1.20`.
5. `rm -rf .next`, `npm run check`, then `npm run dev`

## Tests
1. The SQL editor reports success.
2. On the phone, open the network address and press the light/dark button: the page changes. Sign-in may still not work from that address.

## If something fails
Send the exact error text.

## Next
Commit and push. 0037: the staff "send link" button and the customer's form page.
