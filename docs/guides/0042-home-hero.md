# 0042: Framed home hero

Apply after 0041 (and after reverting the first 0042). No database change.

A running `npm run dev` does not pick up edits to `globals.css`, so stop it before applying any patch.

## Steps
1. Stop `npm run dev`, then `git apply 0042-home-hero-v2.patch`
2. `rm -rf .next`, `npm run check`, `npm run dev`

## Tests
1. `/` on a laptop and a phone, light and dark: framed hero, welcome on two lines, no common requests.
2. Type in the search box and press Search: the list filters.

## If something fails
Send a screenshot and the exact error text.

## Next
Commit and push.
