// Prints a new staff proof key and the line to put in .env.local, and the SQL to run once in the Supabase SQL editor.
// Run it on your own computer, never in a shared place. Usage: node scripts/generate-staff-proof-key.mjs
import { randomBytes } from "node:crypto";

const key = randomBytes(32).toString("base64url");
console.log(`STAFF_PROOF_KEY=${key}`);
console.error(
  [
    "",
    "1. Put the line above in .env.local, and later as a hosting secret (docs/KEYS.md).",
    "2. In the Supabase SQL editor, run this once, with the same key in place of the words KEY HERE:",
    "     insert into public.server_secrets (name, value) values ('staff_proof_key', 'KEY HERE')",
    "     on conflict (name) do update set value = excluded.value;",
    "3. The key in .env.local and the key in the database must be identical, or nobody can use the staff area.",
    "Keep it secret. Do not commit it, paste it into chat or put it in a NEXT_PUBLIC_ setting.",
  ].join("\n"),
);
