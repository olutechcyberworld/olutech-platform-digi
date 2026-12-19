import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const script = resolve("scripts/check-secret-leak.mjs");
const SUPABASE = "sb_secret_0123456789abcdefghij";
const KEY_B64 = "Zm9vYmFyLW5vdC1hLXJlYWwta2V5LWp1c3QtdGVzdA==";
const dirs: string[] = [];

function run(files: Record<string, string>, env: Record<string, string>, settingsFiles: Record<string, string> = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "leak-"));
  dirs.push(cwd);
  mkdirSync(join(cwd, ".next"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, ".next", name), text);
  for (const [name, text] of Object.entries(settingsFiles)) writeFileSync(join(cwd, name), text);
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

  describe("settings files", () => {
    const LONG = "s3cr3t_value_0123456789abcdefABCDEF";
    it("reads the secret from .env.local, with nothing exported, and finds it in the build output", () => {
      const clean = run({ "a.js": "x" }, {}, { ".env.local": `SUPABASE_SECRET_KEY=${SUPABASE}\n` });
      expect(clean.status).toBe(0);
      expect(clean.stdout).toContain("Checked: SUPABASE_SECRET_KEY");
      const leak = run({ "a.js": SUPABASE }, {}, { ".env.local": `SUPABASE_SECRET_KEY=${SUPABASE}\n` });
      expect(leak.status).toBe(1);
      expect(leak.stderr).toContain("SUPABASE_SECRET_KEY");
      expect(leak.stderr).not.toContain(SUPABASE);
    });
    it("checks every secret that the file sets, and names those it checked but never prints a value", () => {
      const r = run({ "a.js": `var k="${LONG}"` }, {}, { ".env.local": `SUPABASE_SECRET_KEY=${SUPABASE}\nJOBS_SECRET=${LONG}\nSTAFF_PROOF_KEY=\n` });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("JOBS_SECRET");
      const ok = run({ "a.js": "x" }, {}, { ".env.local": `SUPABASE_SECRET_KEY=${SUPABASE}\nJOBS_SECRET=${LONG}\nSTAFF_PROOF_KEY=\n` });
      expect(ok.stdout).toContain("Checked: SUPABASE_SECRET_KEY, JOBS_SECRET.");
      expect(ok.stdout + ok.stderr).not.toContain(LONG);
    });
    it("strips quotes, ignores comments and blank lines, and treats a blank value as not set", () => {
      const quoted = run({ "a.js": SUPABASE }, {}, { ".env.local": `# note\n\nexport SUPABASE_SECRET_KEY="${SUPABASE}"\n` });
      expect(quoted.status).toBe(1);
      const blank = run({ "a.js": "x" }, {}, { ".env.local": "SUPABASE_SECRET_KEY=\n" });
      expect(blank.status).toBe(2);
      const commented = run({ "a.js": "x" }, {}, { ".env.local": `# SUPABASE_SECRET_KEY=${SUPABASE}\n` });
      expect(commented.status).toBe(2);
    });
    it("lets the environment override the file, and the earlier file win over the later one", () => {
      const other = "sb_secret_zzzzzzzzzzzzzzzzzzzz";
      const envWins = run({ "a.js": other }, { SUPABASE_SECRET_KEY: other }, { ".env.local": `SUPABASE_SECRET_KEY=${SUPABASE}\n` });
      expect(envWins.status).toBe(1);
      const localWins = run({ "a.js": SUPABASE }, {}, { ".env.local": `SUPABASE_SECRET_KEY=${SUPABASE}\n`, ".env": `SUPABASE_SECRET_KEY=${other}\n` });
      expect(localWins.status).toBe(1);
      const laterIgnored = run({ "a.js": other }, {}, { ".env.local": `SUPABASE_SECRET_KEY=${SUPABASE}\n`, ".env": `SUPABASE_SECRET_KEY=${other}\n` });
      expect(laterIgnored.status).toBe(0);
    });
    it("skips a blank value so that a real one in a later file is still checked (the stricter reading)", () => {
      const r = run({ "a.js": SUPABASE }, {}, { ".env.local": "SUPABASE_SECRET_KEY=\n", ".env": `SUPABASE_SECRET_KEY=${SUPABASE}\n` });
      expect(r.status).toBe(1);
    });
    it("tells you where to put the key, and does not tell you to export anything", () => {
      const r = run({ "a.js": "x" }, {});
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(".env.local");
      expect(r.stderr).not.toMatch(/export|before running/i);
    });
  });
});
