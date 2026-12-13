import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const script = resolve("scripts/run-job.mjs");
const SECRET = "run-job-test-secret-0123456789abcdef0123";
let server: Server | undefined;
const dirs: string[] = [];
afterEach(async () => { await new Promise((r) => (server ? server.close(() => r(null)) : r(null))); server = undefined; dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });

async function serve(status: number, seen: IncomingMessage[]): Promise<string> {
  server = createServer((req, res) => { seen.push(req); res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify({ job: "hourly", ok: status === 200, steps: {} })); });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
  return `http://127.0.0.1:${(server!.address() as { port: number }).port}`;
}
function run(args: string[], env: Record<string, string>, cwd?: string): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((done) => {
    const p = spawn("node", [script, ...args], { cwd: cwd ?? process.cwd(), env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv });
    let out = ""; let err = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => done({ code, out, err }));
  });
}

describe("scripts/run-job.mjs", () => {
  it("posts to the job route with the bearer secret, prints the answer, never prints the secret, and exits 0", async () => {
    const seen: IncomingMessage[] = [];
    const base = await serve(200, seen);
    const r = await run(["hourly", base], { JOBS_SECRET: SECRET });
    expect(r.code).toBe(0);
    expect([seen[0].method, seen[0].url, seen[0].headers.authorization]).toEqual(["POST", "/api/jobs/run?job=hourly", `Bearer ${SECRET}`]);
    expect(r.out).toContain("HTTP 200");
    expect(r.out + r.err).not.toContain(SECRET);
  });
  it("exits 1 when the job answers with a failure", async () => {
    const base = await serve(401, []);
    const r = await run(["daily", base], { JOBS_SECRET: SECRET });
    expect(r.code).toBe(1);
    expect(r.out).toContain("HTTP 401");
  });
  it("reads the secret from .env.local when the environment has none", async () => {
    const seen: IncomingMessage[] = [];
    const base = await serve(200, seen);
    const cwd = mkdtempSync(join(tmpdir(), "runjob-")); dirs.push(cwd);
    writeFileSync(join(cwd, ".env.local"), `OTHER=1\r\nJOBS_SECRET="${SECRET}"\r\n`);
    const r = await run(["hourly", base], {}, cwd);
    expect(r.code).toBe(0);
    expect(seen[0].headers.authorization).toBe(`Bearer ${SECRET}`);
  });
  it("explains itself and exits 2 without a secret, or with an unknown job", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "runjob-")); dirs.push(cwd);
    const noSecret = await run(["hourly"], {}, cwd);
    expect([noSecret.code, noSecret.err]).toEqual([2, expect.stringContaining("generate-jobs-secret")]);
    const blank = (writeFileSync(join(cwd, ".env.local"), "JOBS_SECRET=\n"), await run(["hourly"], {}, cwd));
    expect(blank.code).toBe(2);
    expect((await run(["weekly"], { JOBS_SECRET: SECRET })).code).toBe(2);
  });
  it("says so when the site is not running", async () => {
    const r = await run(["hourly", "http://127.0.0.1:9"], { JOBS_SECRET: SECRET });
    expect(r.code).toBe(1);
    expect(r.err).toContain("Is the site running");
  });
});
