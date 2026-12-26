# 0043: Request form in steps, with an age check

Apply after 0042 (v2). No database change.

## Steps
1. Stop `npm run dev`, then `git apply 0043-request-steps.patch`
2. `rm -rf .next`, `npm run check`, `npm run dev`

## Tests
1. Open the NERD request: the age pop-up appears once per browser tab. "No" stops you. A new tab asks again.
2. A date of birth under 18 is refused at "Next" and again by the server.
3. On a phone there are four tabs; on a laptop three, with the fees and submit at the side.
4. Submit a test request while signed in.

## Recorded decision
Until parental consent is built, every service refuses under-18s. Services without a date of birth rely on the pop-up alone.

## If something fails
Send a screenshot and the exact error text.
