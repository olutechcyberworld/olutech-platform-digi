// Prints one new encryption key line for SENSITIVE_DATA_KEY. Run it on your own computer, never in a shared place.
// Usage: node scripts/generate-encryption-key.mjs [key-id]     (default id: k plus today's date, for example k20261130)
import { randomBytes } from "node:crypto";

const id = process.argv[2] ?? `k${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`;
if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) {
  console.error("The key id must be 1 to 32 letters, digits, underscores or dashes.");
  process.exit(2);
}
console.log(`SENSITIVE_DATA_KEY=${id}:${randomBytes(32).toString("base64")}`);
console.error(
  [
    "",
    "Keep this line secret. Do not commit it, paste it into chat or put it in a NEXT_PUBLIC_ setting.",
    "Save a copy in your password manager now: if the key is lost, encrypted answers still in progress cannot be read.",
    "See docs/KEYS.md for where it goes and how to rotate it.",
  ].join("\n"),
);
