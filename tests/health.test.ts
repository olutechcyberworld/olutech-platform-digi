import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const jobStatus = vi.fn();
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({ rpc: () => ({ abortSignal: () => rpc() }) }) }));
vi.mock("@/lib/env/public", () => ({ getPublicEnv: () => ({ NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "k".repeat(30) }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/jobs/db", () => ({ jobStatus: () => jobStatus() }));

const req = (query = "") => { const url = new URL(`https://x.test/api/health${query}`); return Object.assign(new Request(url), { nextUrl: url }) as never; };
const hours = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

beforeEach(() => { rpc.mockReset(); jobStatus.mockReset(); rpc.mockResolvedValue({ data: "2026-12-11T10:00:00Z", error: null }); });

describe("GET /api/health", () => {
  it("answers ok with the database alone, and never asks about the jobs without ?check=jobs", async () => {
    const { GET } = await import("@/app/api/health/route");
    const r = await GET(req());
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: "ok" });
    expect(jobStatus).not.toHaveBeenCalled();
  });
  it("answers 503 when the database does not answer", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "paused" } });
    const { GET } = await import("@/app/api/health/route");
    expect((await GET(req())).status).toBe(503);
    expect((await GET(req("?check=jobs"))).status).toBe(503);
    expect(jobStatus).not.toHaveBeenCalled();
  });
  it("with ?check=jobs answers ok only when both jobs ran recently, and shows one word, no times", async () => {
    jobStatus.mockResolvedValue([{ job: "hourly", lastRunAt: hours(0.2), lastOkAt: hours(0.2) }, { job: "daily", lastRunAt: hours(5), lastOkAt: hours(5) }]);
    const { GET } = await import("@/app/api/health/route");
    const r = await GET(req("?check=jobs"));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ status: "ok", jobs: "ok" });
  });
  it("with ?check=jobs answers 503 when the schedule has stopped or has never run", async () => {
    const { GET } = await import("@/app/api/health/route");
    jobStatus.mockResolvedValue([{ job: "hourly", lastRunAt: hours(6), lastOkAt: hours(6) }, { job: "daily", lastRunAt: hours(5), lastOkAt: hours(5) }]);
    let r = await GET(req("?check=jobs"));
    expect([r.status, await r.json()]).toEqual([503, { status: "error", jobs: "late" }]);
    jobStatus.mockResolvedValue([{ job: "hourly", lastRunAt: null, lastOkAt: null }, { job: "daily", lastRunAt: null, lastOkAt: null }]);
    r = await GET(req("?check=jobs"));
    expect([r.status, await r.json()]).toEqual([503, { status: "error", jobs: "never_run" }]);
  });
  it("answers 503 without details when the job status cannot be read", async () => {
    jobStatus.mockRejectedValue(new Error("secret"));
    const { GET } = await import("@/app/api/health/route");
    const r = await GET(req("?check=jobs"));
    expect([r.status, await r.json()]).toEqual([503, { status: "error" }]);
  });
});
