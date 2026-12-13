// After `npm run build`, confirms that no real secret value appears anywhere in the build output.
// Checks SUPABASE_SECRET_KEY (required) and, when they are set, the encryption keys and the email key.
// Usage: SUPABASE_SECRET_KEY=... npm run check:leak
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const env = process.env;
if (!env.SUPABASE_SECRET_KEY || env.SUPABASE_SECRET_KEY.length < 20) {
  console.error("Set SUPABASE_SECRET_KEY to the real value (or a realistic dummy) before running this check.");
  process.exit(2);
}

/** An encryption key setting looks like id:key. The key part is the secret, so that is what is searched for. */
const keyPart = (value) => (value && value.includes(":") ? value.slice(value.indexOf(":") + 1) : value);

const secrets = [
  ["SUPABASE_SECRET_KEY", env.SUPABASE_SECRET_KEY],
  ["SENSITIVE_DATA_KEY", keyPart(env.SENSITIVE_DATA_KEY)],
  ["SENSITIVE_DATA_KEY_PREVIOUS", keyPart(env.SENSITIVE_DATA_KEY_PREVIOUS)],
  ["RESEND_API_KEY", env.RESEND_API_KEY],
  ["STAFF_PROOF_KEY", env.STAFF_PROOF_KEY],
  ["JOBS_SECRET", env.JOBS_SECRET],
].filter(([, value]) => typeof value === "string" && value.length >= 20);

const leaked = new Map();
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const info = statSync(path);
    if (info.isDirectory()) walk(path);
    else if (info.size < 20_000_000) {
      const text = readFileSync(path, "utf8");
      for (const [label, value] of secrets) if (text.includes(value)) leaked.set(label, [...(leaked.get(label) ?? []), path]);
    }
  }
}
for (const dir of [".next", ".open-next"]) if (existsSync(dir)) walk(dir);

if (leaked.size) {
  for (const [label, paths] of leaked) console.error(`SECRET FOUND in build output: ${label}\n${paths.join("\n")}`);
  process.exit(1);
}
console.log(`OK: none of the ${secrets.length} secret value(s) set for this check appears in the build output.`);
