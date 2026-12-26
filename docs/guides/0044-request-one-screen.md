# 0044: Request form on one screen, and the phone crash

Apply after 0043. No database change.

## Steps
1. Stop `npm run dev`, then `git apply 0044-request-one-screen.patch`
2. `rm -rf .next`, `npm run check`, `npm run dev`

## Tests
1. Laptop: each step, the fees and submit fit without scrolling. "What we do and what you do" opens in a pop-up.
2. Phone over the network address: the request form opens with no error.
3. Signed in: "Review" opens a pop-up of your answers, then confirm.

## If something fails
Send a screenshot and the exact error text.
