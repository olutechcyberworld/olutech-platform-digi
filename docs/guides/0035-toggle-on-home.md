# 0035: Light and dark on the home page

The top of the home page was deep green in both modes, so the button seemed to do nothing there. It now follows the mode. No database change.

## Steps
1. `git apply 0035-toggle-on-home.patch`
2. `rm -rf .next`, `npm run check`, then `npm run dev`

## Tests
Press the button on `/`, then on `/services`: the whole page changes each time. The footer stays green in both.

## If the button still changes nothing anywhere
Say which address you open (localhost, or a network address from a phone) and send the browser console text.

## Next
Commit and push.
