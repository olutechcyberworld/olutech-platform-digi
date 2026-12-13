# Encryption key for sensitive answers

Sensitive answers (for example a date of birth, state of origin or religion on a CV) are encrypted by the server before they reach the database (amendment A3). The database holds only unreadable bytes and the id of the key that sealed them. The key lives only as a hosting secret and in your own safe copy.

## What the key protects, and what it does not

It keeps the answers confidential if someone reads the database or a backup, and it detects any tampering with a stored value. Each value is also bound to its ticket and field, so copying it to another ticket makes it unreadable. It is not the defence against bad input or injection; validation, constraints and row-level security handle those.

## Make a key

On your own computer, from the project folder:

```
node scripts/generate-encryption-key.mjs
```

It prints one line such as `SENSITIVE_DATA_KEY=k20261130:AbC...=`. The part before the colon is the key id (it is stored with every encrypted value) and the part after is the key.

1. Save the whole line in your password manager first.
2. For local work, paste it into `.env.local`.
3. For the live site, set it as a Cloudflare secret: `npx wrangler secret put SENSITIVE_DATA_KEY`, then paste only the value after the equals sign when asked.

Never commit it, paste it into a chat or give it a `NEXT_PUBLIC_` name. Use a different key for local testing and for the live site.

## If the key is lost

Answers still waiting to be used cannot be read, so affected customers resubmit. Delivered files and payment records are not affected, and the retention rules delete answers within days anyway. This is why a safe copy matters but a loss is not a disaster.

## Rotate the key

Rotate if the key may have been exposed, or on a schedule you choose.

1. Generate a new key with a new id.
2. Move the current line to `SENSITIVE_DATA_KEY_PREVIOUS` and put the new line in `SENSITIVE_DATA_KEY`. New values are sealed with the new key; old values still open with the previous one.
3. Keep the previous key until no stored answer uses it. In the Supabase SQL editor, run (replace `k20261130` with the old key's id):

```
select count(*) from public.ticket_answers where key_id = 'k20261130';
```

4. When the count is 0, delete `SENSITIVE_DATA_KEY_PREVIOUS`.

Only two key slots exist. Do not rotate a second time until step 4 is done, or answers sealed by the oldest key become unreadable.

## The staff proof key (STAFF_PROOF_KEY)

Every staff request carries a proof that only our server can make (amendment A23). The proof is made with a secret key that must be identical in two places: your settings (`.env.local` on your computer, a hosting secret on the live site) and one row in the database table `server_secrets`. A sign-in token copied from a browser is useless for calling staff functions directly, because the copier does not have this key.

1. Run `node scripts/generate-staff-proof-key.mjs`. It prints a line `STAFF_PROOF_KEY=...` and the SQL to run. Save a copy in your password manager.
2. Put the line in `.env.local`, and later set it as a hosting secret with `npx wrangler secret put STAFF_PROOF_KEY`, pasting only the value.
3. In the Supabase SQL editor run the SQL the script printed, with the same value. Never paste the key into chat.
4. Restart the app. If staff pages keep sending you back to the sign-in, the terminal says whether the key is missing or different.

To change it later, generate a new key, update the database row and the setting at the same moment, and restart. Staff are signed out once. There is no previous-key slot, so there is a short period during a change when staff requests are refused.

## The jobs secret (JOBS_SECRET)

The scheduled jobs run through a web address on your own site, `/api/jobs/run` (amendment A24). Whoever knows this secret can start a run, so nothing runs without it. It is set in two places that must hold the same value on the live site: the site's settings and the worker's scheduled handler, which read it from the same Cloudflare secret. It is not stored in the database, so your computer and the live site can use different values.

1. Run `node scripts/generate-jobs-secret.mjs`. It prints a line `JOBS_SECRET=...`. Save a copy in your password manager. Generate a separate one for the live site.
2. For testing on your computer put the line in `.env.local` and restart `npm run dev`. For the live site run `npx wrangler secret put JOBS_SECRET` and paste only the value.
3. To change it, generate a new one and set it the same way. Nothing else needs to change. A run that arrives during the change is refused and the next hour's run works.

`JOBS_MAX_SUBREQUESTS` is not a secret. It is the most outside calls (database, storage and email) one run may make. Leave it blank on the free plan, where 40 is used. If you move to the $5 plan, set it to a larger number such as 900 and the jobs do more per run.
