// After `npm run build`, confirms the real secret key value appears nowhere in the build output.
// Usage: SUPABASE_SECRET_KEY=... npm run check:leak
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const secret = process.env.SUPABASE_SECRET_KEY;
if (!secret || secret.length < 20) {
  console.error("Set SUPABASE_SECRET_KEY to the real value (or a realistic dummy) before running this check.");
  process.exit(2);
}

const hits = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const info = statSync(path);
    if (info.isDirectory()) walk(path);
    else if (info.size < 20_000_000 && readFileSync(path, "utf8").includes(secret)) hits.push(path);
  }
}
for (const dir of [".next", ".open-next"]) if (existsSync(dir)) walk(dir);

if (hits.length) {
  console.error("SECRET FOUND in build output:\n" + hits.join("\n"));
  process.exit(1);
}
console.log("OK: the secret key does not appear in the build output.");
