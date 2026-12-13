import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { runScheduled } from "@/lib/jobs/scheduled";
import { CRON_DAILY, CRON_HOURLY, jobForCron } from "@/lib/jobs/schedule";

const ok = () => new Response("{}", { status: 200 });

describe("the scheduled handler", () => {
  it("asks the application to run the job for the cron that fired, with the secret as a bearer token", async () => {
    const handle = vi.fn(async (r: Request) => { void r; return ok(); });
    await runScheduled({ cron: CRON_HOURLY }, { JOBS_SECRET: "  the-secret  " }, handle);
    await runScheduled({ cron: CRON_DAILY }, { JOBS_SECRET: "the-secret" }, handle);
    const [a, b] = handle.mock.calls.map((c) => c[0]);
    expect([a.method, new URL(a.url).pathname, new URL(a.url).searchParams.get("job"), a.headers.get("authorization")]).toEqual(["POST", "/api/jobs/run", "hourly", "Bearer the-secret"]);
    expect(new URL(b.url).searchParams.get("job")).toBe("daily");
  });

  it("fails loudly for a cron it does not know, so a mismatch with wrangler.jsonc is seen", async () => {
    const handle = vi.fn(async () => ok());
    await expect(runScheduled({ cron: "*/5 * * * *" }, { JOBS_SECRET: "x" }, handle)).rejects.toThrow(/unknown cron/);
    expect(handle).not.toHaveBeenCalled();
  });

  it("fails loudly, naming the fix, when the secret is not set", async () => {
    const handle = vi.fn(async () => ok());
    for (const env of [{}, { JOBS_SECRET: "" }, { JOBS_SECRET: "  " }]) await expect(runScheduled({ cron: CRON_HOURLY }, env, handle)).rejects.toThrow(/wrangler secret put JOBS_SECRET/);
    expect(handle).not.toHaveBeenCalled();
  });

  it("throws when the job answers with a failure, so Cloudflare records the run as failed", async () => {
    await expect(runScheduled({ cron: CRON_HOURLY }, { JOBS_SECRET: "x" }, async () => new Response("{}", { status: 500 }))).rejects.toThrow(/hourly job failed with status 500/);
    await expect(runScheduled({ cron: CRON_DAILY }, { JOBS_SECRET: "x" }, async () => new Response("{}", { status: 401 }))).rejects.toThrow(/status 401/);
  });
});

describe("the worker configuration", () => {
  // wrangler.jsonc allows comments; strip whole-line ones before parsing.
  const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n"));

  it("lists exactly the two cron expressions the handler recognises", () => {
    expect(config.triggers.crons).toEqual([CRON_HOURLY, CRON_DAILY]);
    for (const cron of config.triggers.crons) expect(jobForCron(cron)).not.toBeNull();
  });
  it("stays within the free plan's five cron triggers", () => {
    expect(config.triggers.crons.length).toBeLessThanOrEqual(5);
  });
  it("starts the custom worker, which re-uses the generated fetch handler and adds the scheduled one", () => {
    expect(config.main).toBe("custom-worker.ts");
    const worker = readFileSync("custom-worker.ts", "utf8");
    expect(worker).toContain("./.open-next/worker.js");
    expect(worker).toMatch(/fetch: handler\.fetch/);
    expect(worker).toMatch(/async scheduled\(/);
    expect(worker).toContain("ctx.waitUntil(runScheduled(");
  });
  it("keeps the asset binding of the generated build", () => {
    expect(config.assets).toEqual({ directory: ".open-next/assets", binding: "ASSETS" });
  });
  it("keeps the job route out of the sign-in session refresh, like the health check", () => {
    const proxy = readFileSync("src/proxy.ts", "utf8");
    expect(proxy).toMatch(/matcher: \[".*api\/health\|api\/jobs/);
  });
});
