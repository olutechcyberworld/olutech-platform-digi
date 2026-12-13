import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const script = resolve("scripts/check-secret-leak.mjs");
const SUPABASE = "sb_secret_0123456789abcdefghij";
const KEY_B64 = "Zm9vYmFyLW5vdC1hLXJlYWwta2V5LWp1c3QtdGVzdA==";
const dirs: string[] = [];

function run(files: Record<string, string>, env: Record<string, string>) {
  const cwd = mkdtempSync(join(tmpdir(), "leak-"));
  dirs.push(cwd);
  mkdirSync(join(cwd, ".next"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, ".next", name), text);
  return spawnSync("node", [script], { cwd, encoding: "utf8", env: { PATH: process.env.PATH ?? "", NODE_ENV: "test", ...env } as NodeJS.ProcessEnv });
}
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("secret leak check", () => {
  it("passes a clean build and says how many secrets it looked for", () => {
    const r = run({ "page.js": "console.log('hello')" }, { SUPABASE_SECRET_KEY: SUPABASE, SENSITIVE_DATA_KEY: `k1:${KEY_B64}` });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/none of the 2 secret/);
  });
  it("fails when the encryption key appears in the output, naming it without printing it", () => {
    const r = run({ "chunk.js": `var k="${KEY_B64}";` }, { SUPABASE_SECRET_KEY: SUPABASE, SENSITIVE_DATA_KEY: `k1:${KEY_B64}` });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("SENSITIVE_DATA_KEY");
    expect(r.stderr).not.toContain(KEY_B64);
  });
  it("fails for the Supabase secret and the email key too", () => {
    expect(run({ "a.js": SUPABASE }, { SUPABASE_SECRET_KEY: SUPABASE }).status).toBe(1);
    expect(run({ "a.js": "re_0123456789abcdefghij" }, { SUPABASE_SECRET_KEY: SUPABASE, RESEND_API_KEY: "re_0123456789abcdefghij" }).status).toBe(1);
  });
  it("fails for the jobs secret too, naming it without printing it", () => {
    const jobs = "jobs_0123456789abcdefghijklmnopqrstuvwxyz";
    const r = run({ "worker.js": `fetch("x",{headers:{Authorization:"Bearer ${jobs}"}})` }, { SUPABASE_SECRET_KEY: SUPABASE, JOBS_SECRET: jobs });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("JOBS_SECRET");
    expect(r.stderr).not.toContain(jobs);
  });
  it("still refuses to run without the Supabase secret", () => {
    expect(run({}, {}).status).toBe(2);
  });
});
