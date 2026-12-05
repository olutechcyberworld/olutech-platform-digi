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
