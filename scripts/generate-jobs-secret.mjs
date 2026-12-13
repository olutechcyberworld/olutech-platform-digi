// Prints a new secret for the scheduled jobs. Run it on your own computer, never in a shared place.
// Usage: node scripts/generate-jobs-secret.mjs
import { randomBytes } from "node:crypto";

console.log(`JOBS_SECRET=${randomBytes(32).toString("base64url")}`);
console.error(
  [
    "",
    "1. Put the line above in .env.local to test the jobs on your own computer.",
    "2. For the live site, store the same value (without the JOBS_SECRET= part) as a Cloudflare secret:",
    "     npx wrangler secret put JOBS_SECRET",
    "   The worker and the site read the same secret from there (docs/START-HERE.md, Part 5).",
    "Keep it secret. Do not commit it, paste it into chat or put it in a NEXT_PUBLIC_ setting.",
  ].join("\n"),
);
