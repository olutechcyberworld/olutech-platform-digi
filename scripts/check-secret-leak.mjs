// After `npm run build`, confirms that no real secret value appears anywhere in the build output.
// Run it with: npm run check:leak
//
// The values are read the way the build itself reads them: from the environment first, then from the same settings files
// Next.js uses (.env.production.local, .env.local, .env.production, .env), so nothing has to be typed or exported first.
// It checks SUPABASE_SECRET_KEY (required) and, when they are set, the encryption key, the staff proof key, the jobs secret and the
// email key. It prints which secrets it checked, never their values.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Reads KEY=value lines. Blank values count as not set. Surrounding quotes are removed. */
function parseEnvFile(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue; // a line that starts with # is a comment, and does not match the pattern above
    const value = m[2].replace(/^(["'])(.*)\1$/, "$2");
    if (value !== "") out[m[1]] = value;
  }
  return out;
}

const files = [".env.production.local", ".env.local", ".env.production", ".env"];
const fromFiles = {};
for (const f of files) {
  if (!existsSync(f)) continue;
  for (const [k, v] of Object.entries(parseEnvFile(readFileSync(f, "utf8")))) if (!(k in fromFiles)) fromFiles[k] = v; // the first file listed wins
}
const env = { ...fromFiles, ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => typeof v === "string" && v !== "")) };

if (!env.SUPABASE_SECRET_KEY || env.SUPABASE_SECRET_KEY.length < 20) {
  console.error("SUPABASE_SECRET_KEY is missing or too short. Put the real value in .env.local (the same file the build reads) and run this again.");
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
console.log(`Checked: ${secrets.map(([label]) => label).join(", ")}.`);
