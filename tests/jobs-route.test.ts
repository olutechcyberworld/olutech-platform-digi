import { beforeEach, describe, expect, it, vi } from "vitest";

const runHourly = vi.fn();
const runDaily = vi.fn();
vi.mock("@/lib/jobs/run", () => ({ runHourly: (...a: unknown[]) => runHourly(...a), runDaily: (...a: unknown[]) => runDaily(...a) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/email", () => ({ getEmailProvider: () => ({ name: "x", send: async () => ({ ok: true, providerMessageId: "m" }) }) }));
vi.mock("@/lib/env/public", () => ({ getPublicEnv: () => ({ NEXT_PUBLIC_SITE_URL: "https://digitalhub.example.com" }) }));

const SECRET = "s".repeat(40);

function req(opts: { method?: string; auth?: string | null; query?: string } = {}) {
  const headers = new Headers();
  if (opts.auth !== null) headers.set("authorization", opts.auth ?? `Bearer ${SECRET}`);
  const url = new URL(`https://x.test/api/jobs/run${opts.query ?? "?job=hourly"}`);
  return Object.assign(new Request(url, { method: opts.method ?? "POST", headers }), { nextUrl: url }) as never;
}

async function route() { return import("@/app/api/jobs/run/route"); }

beforeEach(() => {
  runHourly.mockReset(); runDaily.mockReset();
  runHourly.mockResolvedValue({ job: "hourly", ok: true, steps: { purged: 2 }, errors: [], subrequests: 9 });
  runDaily.mockResolvedValue({ job: "daily", ok: true, steps: {}, errors: [], subrequests: 3 });
  process.env.JOBS_SECRET = SECRET;
  delete process.env.JOBS_MAX_SUBREQUESTS;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("POST /api/jobs/run", () => {
  it("runs nothing without the secret, with a wrong secret, or with the secret in the wrong place", async () => {
    const { POST } = await route();
    for (const auth of [null, "Bearer wrong", `Basic ${SECRET}`, SECRET, `Bearer ${SECRET} extra`]) {
      const r = await POST(req({ auth }));
      expect(r.status, String(auth)).toBe(401);
    }
    expect(runHourly).not.toHaveBeenCalled();
  });

  it("says it is not configured, without naming a value, when the secret is missing or too short", async () => {
    const { POST } = await route();
    for (const value of [undefined, "", "   ", "short"]) {
      if (value === undefined) delete process.env.JOBS_SECRET; else process.env.JOBS_SECRET = value;
      const r = await POST(req());
      expect(r.status).toBe(503);
      expect(JSON.stringify(await r.json())).not.toContain("short");
    }
    expect(runHourly).not.toHaveBeenCalled();
  });

  it("runs the hourly or the daily job as asked, and reports counts only", async () => {
    const { POST } = await route();
    const h = await POST(req({ query: "?job=hourly" }));
    expect(h.status).toBe(200);
    expect(await h.json()).toEqual({ job: "hourly", ok: true, steps: { purged: 2 }, errors: [], subrequests: 9 });
    const d = await POST(req({ query: "?job=daily" }));
    expect(d.status).toBe(200);
    expect(runDaily).toHaveBeenCalledTimes(1);
  });

  it("refuses an unknown or missing job name", async () => {
    const { POST } = await route();
    for (const query of ["?job=weekly", "?job=", "", "?job=HOURLY"]) expect((await POST(req({ query }))).status, query).toBe(400);
    expect(runHourly).not.toHaveBeenCalled();
  });

  it("answers 500 when a step failed, so the schedule shows a failure, and still returns the summary", async () => {
    runHourly.mockResolvedValue({ job: "hourly", ok: false, steps: {}, errors: ["purge"], subrequests: 5 });
    const { POST } = await route();
    const r = await POST(req());
    expect(r.status).toBe(500);
    expect((await r.json()).errors).toEqual(["purge"]);
  });

  it("answers 500 without details when the run itself throws", async () => {
    runHourly.mockRejectedValue(new Error("Ada Obi's row"));
    const { POST } = await route();
    const r = await POST(req());
    expect(r.status).toBe(500);
    expect(JSON.stringify(await r.json())).not.toContain("Ada");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("Ada");
  });

  it("gives the run the budget from the setting, and 40 by default", async () => {
    const { POST } = await route();
    await POST(req());
    expect(runHourly.mock.calls[0][0].budget.total).toBe(40);
    process.env.JOBS_MAX_SUBREQUESTS = "900";
    await POST(req());
    expect(runHourly.mock.calls[1][0].budget.total).toBe(900);
  });

  it("is never cached, and a GET starts nothing", async () => {
    const { POST, GET, dynamic } = await route();
    expect(dynamic).toBe("force-dynamic");
    expect((await POST(req())).headers.get("cache-control")).toBe("no-store");
    const g = await GET();
    expect(g.status).toBe(405);
    expect(g.headers.get("allow")).toBe("POST");
    expect(runHourly).toHaveBeenCalledTimes(1);
  });
});
