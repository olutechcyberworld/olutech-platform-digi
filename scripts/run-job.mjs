// Runs one scheduled job by hand, for testing (docs/START-HERE.md, Part 4f). It sends the same request that the
// Cloudflare schedule sends, and prints the job's answer: counts only.
//
// Usage:   node scripts/run-job.mjs hourly            (against http://localhost:3000)
//          node scripts/run-job.mjs daily https://digitalhub.olutechworld.com
// The secret is read from the JOBS_SECRET environment variable or from .env.local, and is never printed.
import { existsSync, readFileSync } from "node:fs";

const [job, base = "http://localhost:3000"] = process.argv.slice(2);
if (job !== "hourly" && job !== "daily") {
  console.error("Usage: node scripts/run-job.mjs hourly|daily [site address]");
  process.exit(2);
}

let secret = process.env.JOBS_SECRET?.trim();
if (!secret && existsSync(".env.local")) {
  const line = readFileSync(".env.local", "utf8").split(/\r?\n/).find((l) => l.startsWith("JOBS_SECRET="));
  secret = line?.slice("JOBS_SECRET=".length).trim().replace(/^["']|["']$/g, "");
}
if (!secret) {
  console.error("JOBS_SECRET is not set. Run: node scripts/generate-jobs-secret.mjs, and put the line it prints in .env.local.");
  process.exit(2);
}

let response;
try {
  response = await fetch(new URL(`/api/jobs/run?job=${job}`, base), { method: "POST", headers: { Authorization: `Bearer ${secret}` } });
} catch {
  console.error(`Could not reach ${base}. Is the site running (npm run dev)?`);
  process.exit(1);
}
const text = await response.text();
console.log(`${job}: HTTP ${response.status}`);
try { console.log(JSON.stringify(JSON.parse(text), null, 2)); } catch { console.log(text.slice(0, 500)); }
process.exit(response.ok ? 0 : 1);
