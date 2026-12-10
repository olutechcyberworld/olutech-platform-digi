import { readFileSync, readdirSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clock, idleState, idleTimings, MAX_WARNING_SECONDS, PING_EVERY_MS, RECHECK_SECONDS, SAFETY_SECONDS } from "@/lib/staff/idle";
import { proofBucket, proofHeaders, readProofKey, staffProof } from "@/lib/staff/proof";
import { staffProofFor } from "@/lib/staff/client";
import { endedReason, endStaffSession, sessionEndedPath, sessionIdFromAccessToken, startStaffSession, touchStaffSession } from "@/lib/staff/session";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/route", () => ({ createRouteClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";
import { createRouteClient } from "@/lib/supabase/route";
import { POST as keepalive } from "@/app/staff/keepalive/route";
import { POST as recheck } from "@/app/staff/mfa/recheck/route";
import { POST as verify } from "@/app/staff/mfa/verify/route";
import { GET as sessionEnded } from "@/app/staff/session-ended/route";
import { POST as signout } from "@/app/auth/signout/route";

const SID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const FACTOR = "11111111-1111-4111-8111-111111111111";
const migration = readFileSync("supabase/migrations/20261208000100_staff_session_limits.sql", "utf8");
const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const rpcClient = (result: { data?: unknown; error?: { message: string; code?: string } | null } | Error) =>
  ({ rpc: vi.fn(async () => { if (result instanceof Error) throw result; return { data: result.data ?? null, error: result.error ?? null }; }) }) as unknown as SupabaseClient & { rpc: ReturnType<typeof vi.fn> };
const touchData = (o: Partial<Record<string, unknown>> = {}) => [{ out_live: true, out_idle_seconds: 600, out_limit_seconds_left: 14000, out_reason: "live", ...o }];

describe("reading the session id from a sign-in token", () => {
  it("reads a good one, including the URL-safe alphabet", () => {
    expect(sessionIdFromAccessToken(jwt({ session_id: SID }))).toBe(SID);
    expect(sessionIdFromAccessToken(jwt({ session_id: SID, note: "~~~???>>>" }))).toBe(SID);
  });
  it("returns null for anything that is not a token with a session id", () => {
    for (const bad of [null, undefined, 5, {}, "", "a.b", "a.b.c.d", "h.!!!.s", jwt({}), jwt({ session_id: "nope" }), jwt({ session_id: 5 }), jwt({ session_id: `${SID}x` })]) {
      expect(sessionIdFromAccessToken(bad), String(bad)).toBeNull();
    }
  });
});

describe("the server's side of a staff session", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("reports where a session stands and passes the reason through", async () => {
    expect(await touchStaffSession(rpcClient({ data: touchData() }))).toEqual({ live: true, idleSeconds: 600, limitSecondsLeft: 14000, reason: "live" });
    expect(await touchStaffSession(rpcClient({ data: touchData({ out_live: false, out_reason: "idle", out_limit_seconds_left: 0 }) }))).toMatchObject({ live: false, reason: "idle" });
    expect(await touchStaffSession(rpcClient({ data: touchData()[0] }))).toMatchObject({ live: true });
  });
  it("refuses an answer of the wrong shape, and logs only the error code of a failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(touchStaffSession(rpcClient({ data: touchData({ out_reason: "forever" }) }))).rejects.toThrow();
    await expect(touchStaffSession(rpcClient({ data: touchData({ out_live: "yes" }) }))).rejects.toThrow();
    await expect(touchStaffSession(rpcClient({ error: { message: "secret detail ada@staff.test", code: "XX000" } }))).rejects.toThrow("could not be checked");
    expect(log).toHaveBeenCalledWith("touch_staff_session failed", { code: "XX000" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("ada@staff.test");
  });
  it("starts a session with the sign-in id and the session id, and says nothing of the database on failure", async () => {
    const ok = rpcClient({ data: SID });
    await startStaffSession(ok, "user-1", SID);
    expect(ok.rpc).toHaveBeenCalledWith("start_staff_session", { p_auth_user_id: "user-1", p_session_id: SID });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(startStaffSession(rpcClient({ error: { message: "staff_session: not_staff", code: "P0001" } }), "u", SID)).rejects.toThrow("could not be started");
    expect(log).toHaveBeenCalledWith("start_staff_session failed", { code: "P0001" });
  });
  it("ends a session without ever throwing, so signing out always goes ahead", async () => {
    const ok = rpcClient({});
    await endStaffSession(ok);
    expect(ok.rpc).toHaveBeenCalledWith("end_staff_session");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(endStaffSession(rpcClient({ error: { message: "x", code: "1" } }))).resolves.toBeUndefined();
    await expect(endStaffSession(rpcClient(new Error("network")))).resolves.toBeUndefined();
  });
  it("accepts only the known reasons from a URL", () => {
    expect([endedReason("idle"), endedReason("limit"), endedReason("manual"), endedReason("none")]).toEqual(["idle", "limit", "manual", "none"]);
    expect([endedReason("<script>"), endedReason(null), endedReason(undefined), endedReason("")]).toEqual(["none", "none", "none", "none"]);
    expect(sessionEndedPath("idle")).toBe("/staff/session-ended?reason=idle");
    expect(sessionEndedPath("x&y=1")).toBe("/staff/session-ended?reason=none");
  });
});

describe("the timing of the \"are you still there?\" question", () => {
  const at = (idleFor: number, extra: Partial<Parameters<typeof idleState>[0]> = {}) =>
    idleState({ nowMs: 1_000_000_000 + idleFor * 1000, lastActivityMs: 1_000_000_000, idleSeconds: 600, limitDeadlineMs: 1_000_000_000 + 99_999_000, ...extra });

  it("warns for two minutes and signs out half a minute before the database would", () => {
    expect(idleTimings(600)).toEqual({ signOutAfter: 570, warnAfter: 450 });
    expect(at(0)).toEqual({ phase: "active", secondsLeft: 570 });
    expect(at(449)).toMatchObject({ phase: "active" });
    expect(at(450)).toEqual({ phase: "warning", secondsLeft: 120 });
    expect(at(569)).toEqual({ phase: "warning", secondsLeft: 1 });
    expect(at(570)).toEqual({ phase: "idle_ended", secondsLeft: 0 });
    expect(at(10_000)).toMatchObject({ phase: "idle_ended" });
  });
  it("ends at the total limit even for someone who is active, and the limit wins over everything", () => {
    expect(at(0, { limitDeadlineMs: 1_000_000_000 })).toMatchObject({ phase: "limit_ended" });
    expect(at(1000, { limitDeadlineMs: 1_000_000_000 + 500 })).toMatchObject({ phase: "limit_ended" });
    expect(at(0, { limitDeadlineMs: 1_000_000_001 })).toMatchObject({ phase: "recheck" });
  });
  it("asks for an authenticator code in place for the last five minutes of the total limit", () => {
    expect(RECHECK_SECONDS).toBe(300);
    const deadline = (secondsAway: number) => ({ limitDeadlineMs: 1_000_000_000 + secondsAway * 1000 });
    expect(at(0, deadline(301))).toMatchObject({ phase: "active" });
    expect(at(0, deadline(300))).toEqual({ phase: "recheck", secondsLeft: 300 });
    expect(at(0, deadline(1))).toEqual({ phase: "recheck", secondsLeft: 1 });
    expect(at(0, deadline(0))).toMatchObject({ phase: "limit_ended" });
    // The code box takes the place of the plain "are you still there?" question, and idle time still ends the session.
    expect(at(480, deadline(480 + 200))).toMatchObject({ phase: "recheck", secondsLeft: 200 });
    expect(at(600, deadline(600 + 200))).toMatchObject({ phase: "idle_ended" });
    expect(at(0, deadline(-5))).toMatchObject({ phase: "limit_ended" });
  });
  it("does not go negative when the clock is odd", () => {
    expect(at(-30)).toMatchObject({ phase: "active" });
  });
  it("keeps every allowed setting sensible: warning first, then sign-out, then the database", () => {
    for (let idle = 120; idle <= 3600; idle += 30) {
      const t = idleTimings(idle);
      expect(t.warnAfter, `idle ${idle}`).toBeGreaterThan(0);
      expect(t.warnAfter).toBeLessThan(t.signOutAfter);
      expect(t.signOutAfter - t.warnAfter).toBeLessThanOrEqual(MAX_WARNING_SECONDS);
      expect(t.signOutAfter).toBeLessThan(idle);
      expect(t.signOutAfter).toBeGreaterThanOrEqual(idle - SAFETY_SECONDS);
    }
  });
  it("signs out ahead of the database by more than the time between activity reports", () => {
    expect(SAFETY_SECONDS * 1000).toBeGreaterThan(PING_EVERY_MS);
  });
  it("shows the countdown as minutes and seconds", () => {
    expect([clock(120), clock(61), clock(9), clock(0), clock(-5)]).toEqual(["2:00", "1:01", "0:09", "0:00", "0:00"]);
  });
});

describe("the staff session routes", () => {
  const supabase = (user: unknown, extra: Record<string, unknown> = {}) => ({
    auth: { getUser: vi.fn(async () => ({ data: { user } })), signOut: vi.fn(async () => ({})), ...((extra.auth as object) ?? {}) },
    rpc: vi.fn<(...args: unknown[]) => Promise<{ data: unknown; error: unknown }>>(async () => ({ data: touchData(), error: null })),
    from: vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: extra.staff ?? { id: "s1", active: true } }) }) }) })),
    ...extra,
  });
  const post = (url: string, init: { origin?: string; body?: unknown } = {}) =>
    new NextRequest(`http://localhost:3000${url}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(init.origin ? { origin: init.origin } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, "error").mockImplementation(() => {}); });

  describe("keepalive", () => {
    it("refuses another site before doing anything", async () => {
      const r = await keepalive(post("/staff/keepalive", { origin: "https://evil.example" }));
      expect(r.status).toBe(403);
      expect(createRouteClient).not.toHaveBeenCalled();
    });
    it("says not live to a visitor who is not signed in", async () => {
      vi.mocked(createRouteClient).mockReturnValue(supabase(null) as never);
      const r = await keepalive(post("/staff/keepalive", { origin: "http://localhost:3000" }));
      expect(r.status).toBe(401);
      expect(await r.json()).toEqual({ live: false, reason: "none" });
    });
    it("extends a live session and returns its limits, never cached", async () => {
      vi.mocked(createRouteClient).mockReturnValue(supabase({ id: "u1" }) as never);
      const r = await keepalive(post("/staff/keepalive"));
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(await r.json()).toEqual({ live: true, idleSeconds: 600, limitSecondsLeft: 14000, reason: "live" });
    });
    it("answers 401 with the reason when the session has ended", async () => {
      const s = supabase({ id: "u1" });
      s.rpc.mockResolvedValue({ data: touchData({ out_live: false, out_reason: "idle", out_limit_seconds_left: 0 }), error: null });
      vi.mocked(createRouteClient).mockReturnValue(s as never);
      const r = await keepalive(post("/staff/keepalive"));
      expect(r.status).toBe(401);
      expect(await r.json()).toMatchObject({ live: false, reason: "idle" });
    });
    it("treats a database fault as a fault, not as a sign-out", async () => {
      const s = supabase({ id: "u1" });
      s.rpc.mockResolvedValue({ data: null, error: { message: "down", code: "08006" } });
      vi.mocked(createRouteClient).mockReturnValue(s as never);
      const r = await keepalive(post("/staff/keepalive"));
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ live: true, unavailable: true });
    });
  });

  describe("code verification", () => {
    const good = { factorId: FACTOR, code: "123 456" };
    const admin = () => { const a = rpcClient({ data: SID }); vi.mocked(createAdminClient).mockReturnValue(a as never); return a; };
    const withCode = (user: unknown, token: string | null = jwt({ session_id: SID }), extra: Record<string, unknown> = {}) => {
      const base = supabase(user, extra);
      const challengeAndVerify = vi.fn(async () => ({ data: token ? { access_token: token } : null, error: token ? null : { message: "Invalid code" } }));
      return { ...base, auth: { ...base.auth, mfa: { challengeAndVerify } }, challengeAndVerify };
    };

    it("refuses another site, and a body that is not a factor id and a 6 to 8 digit code", async () => {
      expect((await verify(post("/staff/mfa/verify", { origin: "https://evil.example", body: good }))).status).toBe(403);
      for (const body of [undefined, {}, { factorId: "x", code: "123456" }, { factorId: FACTOR, code: "12ab56" }, { factorId: FACTOR, code: "12345" }, { factorId: FACTOR, code: "123456789" }]) {
        expect((await verify(post("/staff/mfa/verify", { body }))).status, JSON.stringify(body)).toBe(400);
      }
      expect(createRouteClient).not.toHaveBeenCalled();
    });
    it("asks a visitor who is signed out, or an account that is not active staff, to go away", async () => {
      vi.mocked(createRouteClient).mockReturnValue(withCode(null) as never);
      expect((await verify(post("/staff/mfa/verify", { body: good }))).status).toBe(401);
      const s = withCode({ id: "u1" }, undefined, { staff: { id: "s1", active: false } });
      vi.mocked(createRouteClient).mockReturnValue(s as never);
      const a = admin();
      expect((await verify(post("/staff/mfa/verify", { body: good }))).status).toBe(403);
      expect(s.challengeAndVerify).not.toHaveBeenCalled();
      expect(a.rpc).not.toHaveBeenCalled();
    });
    it("never starts a session when the code is wrong, and does not say why", async () => {
      const s = withCode({ id: "u1" }, null);
      vi.mocked(createRouteClient).mockReturnValue(s as never);
      const a = admin();
      const r = await verify(post("/staff/mfa/verify", { body: good }));
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ ok: false, reason: "code" });
      expect(a.rpc).not.toHaveBeenCalled();
    });
    it("starts the session only after a correct code, for this user and the session in the new token", async () => {
      const s = withCode({ id: "u1" });
      vi.mocked(createRouteClient).mockReturnValue(s as never);
      const a = admin();
      const r = await verify(post("/staff/mfa/verify", { origin: "http://localhost:3000", body: good }));
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ ok: true });
      expect(s.challengeAndVerify).toHaveBeenCalledWith({ factorId: FACTOR, code: "123456" });
      expect(a.rpc).toHaveBeenCalledWith("start_staff_session", { p_auth_user_id: "u1", p_session_id: SID });
      expect(s.challengeAndVerify.mock.invocationCallOrder[0]).toBeLessThan(a.rpc.mock.invocationCallOrder[0]);
    });
    it("does not report success when the session could not be started", async () => {
      vi.mocked(createRouteClient).mockReturnValue(withCode({ id: "u1" }, jwt({})) as never);
      const a = admin();
      let r = await verify(post("/staff/mfa/verify", { body: good }));
      expect([r.status, (await r.json()).ok]).toEqual([500, false]);
      expect(a.rpc).not.toHaveBeenCalled();
      vi.mocked(createRouteClient).mockReturnValue(withCode({ id: "u1" }) as never);
      vi.mocked(createAdminClient).mockReturnValue(rpcClient({ error: { message: "x", code: "1" } }) as never);
      r = await verify(post("/staff/mfa/verify", { body: good }));
      expect([r.status, (await r.json()).ok]).toEqual([500, false]);
    });
  });

  describe("with the proof key set", () => {
    const KEY = "test-staff-proof-key-0123456789abcdef";
    const original = process.env.STAFF_PROOF_KEY;
    beforeEach(() => { process.env.STAFF_PROOF_KEY = KEY; });
    afterEach(() => { if (original === undefined) delete process.env.STAFF_PROOF_KEY; else process.env.STAFF_PROOF_KEY = original; });
    const withSession = (user: unknown, extra: Record<string, unknown> = {}) => {
      const c = supabase(user, extra);
      return { ...c, auth: { ...c.auth, getSession: vi.fn(async () => ({ data: { session: { access_token: jwt({ session_id: SID }) } } })) } };
    };

    it("keepalive makes the staff request through a client that carries the proof, and the base client does no staff work", async () => {
      const base = withSession({ id: "u1" });
      const staff = supabase({ id: "u1" });
      vi.mocked(createRouteClient).mockReturnValueOnce(base as never).mockReturnValueOnce(staff as never);
      const r = await keepalive(post("/staff/keepalive"));
      expect(r.status).toBe(200);
      expect(createRouteClient).toHaveBeenCalledTimes(2);
      const options = vi.mocked(createRouteClient).mock.calls[1][2] as { headers: Record<string, string> };
      expect(options.headers["x-staff-proof"]).toMatch(/^[0-9a-f]{64}$/);
      expect(staff.rpc).toHaveBeenCalledWith("touch_staff_session");
      expect(base.rpc).not.toHaveBeenCalled();
    });
    it("never tells the browser that the proof was the reason, and logs the cause for the owner", async () => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const base = withSession({ id: "u1" });
      const staff = supabase({ id: "u1" });
      staff.rpc.mockResolvedValue({ data: touchData({ out_live: false, out_reason: "proof", out_limit_seconds_left: 0 }), error: null });
      vi.mocked(createRouteClient).mockReturnValueOnce(base as never).mockReturnValueOnce(staff as never);
      const r = await keepalive(post("/staff/keepalive"));
      expect(r.status).toBe(401);
      expect(await r.json()).toMatchObject({ live: false, reason: "none" });
      expect(log.mock.calls.flat().join(" ")).toContain("its proof was not accepted");
      expect(log.mock.calls.flat().join(" ")).toContain("server_secrets");
    });
    it("says plainly in the log when the key is not set at all", async () => {
      delete process.env.STAFF_PROOF_KEY;
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const base = withSession({ id: "u1" });
      base.rpc.mockResolvedValue({ data: touchData({ out_live: false, out_reason: "proof", out_limit_seconds_left: 0 }), error: null });
      vi.mocked(createRouteClient).mockReturnValue(base as never);
      const r = await keepalive(post("/staff/keepalive"));
      expect(r.status).toBe(401);
      expect(createRouteClient).toHaveBeenCalledTimes(1);
      expect(log.mock.calls.flat().join(" ")).toContain("STAFF_PROOF_KEY is not set");
    });

    describe("the code recheck near the end of the total limit", () => {
      const good = { code: "123 456" };
      const factors = { data: { totp: [{ id: FACTOR, status: "verified" }, { id: "x", status: "unverified" }] } };
      const make = (opts: { live?: boolean; token?: string | null; factors?: unknown } = {}) => {
        const base = withSession({ id: "u1" }) as ReturnType<typeof withSession> & { challengeAndVerify: ReturnType<typeof vi.fn> };
        const staff = supabase({ id: "u1" });
        staff.rpc.mockResolvedValue({ data: touchData(opts.live === false ? { out_live: false, out_reason: "idle", out_limit_seconds_left: 0 } : {}), error: null });
        const token = opts.token === undefined ? jwt({ session_id: SID }) : opts.token;
        const challengeAndVerify = vi.fn(async () => ({ data: token ? { access_token: token } : null, error: token ? null : { message: "Invalid code" } }));
        const mfa = { listFactors: vi.fn(async () => opts.factors ?? factors), challengeAndVerify };
        base.auth = { ...base.auth, mfa } as never;
        vi.mocked(createRouteClient).mockReturnValueOnce(base as never).mockReturnValueOnce(staff as never);
        return { base, staff, challengeAndVerify, mfa };
      };
      const admin = () => { const a = rpcClient({ data: SID }); vi.mocked(createAdminClient).mockReturnValue(a as never); return a; };

      it("refuses another site, a bad body, a visitor, and an expired session without checking any code", async () => {
        expect((await recheck(post("/staff/mfa/recheck", { origin: "https://evil.example", body: good }))).status).toBe(403);
        for (const body of [undefined, {}, { code: "abc123" }, { code: "12345" }]) expect((await recheck(post("/staff/mfa/recheck", { body }))).status).toBe(400);
        expect(createRouteClient).not.toHaveBeenCalled();

        vi.mocked(createRouteClient).mockReturnValue(withSession(null) as never);
        expect((await recheck(post("/staff/mfa/recheck", { body: good }))).status).toBe(401);

        const m = make({ live: false });
        const a = admin();
        const r = await recheck(post("/staff/mfa/recheck", { body: good }));
        expect([r.status, (await r.json()).reason]).toEqual([401, "session"]);
        expect(m.challengeAndVerify).not.toHaveBeenCalled();
        expect(a.rpc).not.toHaveBeenCalled();
      });
      it("a wrong code or a missing authenticator restarts nothing", async () => {
        let m = make({ token: null });
        let a = admin();
        let r = await recheck(post("/staff/mfa/recheck", { body: good }));
        expect([r.status, (await r.json()).reason]).toEqual([400, "code"]);
        expect(a.rpc).not.toHaveBeenCalled();
        m = make({ factors: { data: { totp: [{ id: "x", status: "unverified" }] } } });
        a = admin();
        r = await recheck(post("/staff/mfa/recheck", { body: good }));
        expect([r.status, (await r.json()).reason]).toEqual([400, "no_factor"]);
        expect(m.challengeAndVerify).not.toHaveBeenCalled();
      });
      it("checks the person's own verified authenticator, then restarts the session for the session in the new token", async () => {
        const m = make();
        const a = admin();
        const r = await recheck(post("/staff/mfa/recheck", { origin: "http://localhost:3000", body: good }));
        expect([r.status, await r.json()]).toEqual([200, { ok: true }]);
        expect(m.challengeAndVerify).toHaveBeenCalledWith({ factorId: FACTOR, code: "123456" });
        expect(a.rpc).toHaveBeenCalledWith("start_staff_session", { p_auth_user_id: "u1", p_session_id: SID });
        expect(m.staff.rpc).toHaveBeenCalledWith("touch_staff_session");
        expect(m.challengeAndVerify.mock.invocationCallOrder[0]).toBeLessThan(a.rpc.mock.invocationCallOrder[0]);
      });
      it("does not report success when the session could not be restarted", async () => {
        make({ token: jwt({}) });
        const a = admin();
        let r = await recheck(post("/staff/mfa/recheck", { body: good }));
        expect([r.status, (await r.json()).ok]).toEqual([500, false]);
        expect(a.rpc).not.toHaveBeenCalled();
        make();
        vi.mocked(createAdminClient).mockReturnValue(rpcClient({ error: { message: "x", code: "1" } }) as never);
        r = await recheck(post("/staff/mfa/recheck", { body: good }));
        expect([r.status, (await r.json()).ok]).toEqual([500, false]);
      });
    });
  });

  describe("session ended and sign-out", () => {
    it("ends the row, then signs out, then sends the person to the sign-in with the reason", async () => {
      const s = supabase({ id: "u1" });
      vi.mocked(createRouteClient).mockReturnValue(s as never);
      const r = await sessionEnded(new NextRequest("http://localhost:3000/staff/session-ended?reason=idle"));
      expect(r.status).toBe(303);
      expect(new URL(r.headers.get("location")!).pathname + new URL(r.headers.get("location")!).search).toBe("/staff/signin?ended=idle");
      expect(s.rpc).toHaveBeenCalledWith("end_staff_session");
      expect(s.rpc.mock.invocationCallOrder[0]).toBeLessThan(s.auth.signOut.mock.invocationCallOrder[0]);
      expect(r.headers.get("cache-control")).toBe("no-store");
    });
    it("turns an unknown reason into none, and still signs out when ending the row fails", async () => {
      const s = supabase({ id: "u1" });
      s.rpc.mockRejectedValue(new Error("down"));
      vi.mocked(createRouteClient).mockReturnValue(s as never);
      const r = await sessionEnded(new NextRequest("http://localhost:3000/staff/session-ended?reason=%3Cscript%3E"));
      expect(r.headers.get("location")).toContain("/staff/signin?ended=none");
      expect(s.auth.signOut).toHaveBeenCalledTimes(1);
    });
    it("ends the staff session row before an ordinary sign-out, too", async () => {
      const s = supabase({ id: "u1" });
      vi.mocked(createRouteClient).mockReturnValue(s as never);
      const r = await signout(new NextRequest("http://localhost:3000/auth/signout", { method: "POST" }));
      expect(r.status).toBe(303);
      expect(s.rpc).toHaveBeenCalledWith("end_staff_session");
      expect(s.rpc.mock.invocationCallOrder[0]).toBeLessThan(s.auth.signOut.mock.invocationCallOrder[0]);
    });
  });
});

describe("the contract with the migration", () => {
  const fn = (name: string) => {
    const start = migration.indexOf(`function public.${name}(`);
    expect(start, name).toBeGreaterThan(-1);
    return migration.slice(start, migration.indexOf("$$;", migration.indexOf("$$", start + 10) + 2));
  };

  it("returns exactly the columns and reasons the server reads", () => {
    const text = fn("touch_staff_session");
    const cols = /returns table \(([^)]*)\)/.exec(text)![1].split(",").map((c) => c.trim().split(/\s+/)[0]).sort();
    expect(cols).toEqual(["out_idle_seconds", "out_limit_seconds_left", "out_live", "out_reason"]);
    const reasons = [...text.matchAll(/'([a-z]+)'::text/g)].map((m) => m[1]);
    expect([...new Set(reasons)].sort()).toEqual(["idle", "limit", "live", "none", "proof"]);
  });
  it("lets only the server layer start a session, and only a signed-in caller touch or end one", () => {
    expect(migration).toContain("grant execute on function public.start_staff_session(uuid, uuid) to service_role;");
    expect(migration).toContain("revoke all on function public.start_staff_session(uuid, uuid) from public, anon, authenticated;");
    expect(migration).toContain("grant execute on function public.touch_staff_session() to authenticated;");
    expect(migration).toContain("revoke all on function public.touch_staff_session() from public, anon;");
    expect(migration).toContain("revoke all on public.staff_sessions from public, anon, authenticated;");
  });
  it("makes both identity functions depend on a live session, and never lets a touch revive an expired one", () => {
    expect(fn("staff_id")).toMatch(/public\.staff_session_live\(s\.id\)/);
    expect(fn("staff_role")).toMatch(/public\.staff_session_live\(s\.id\)/);
    const touch = fn("touch_staff_session");
    const update = touch.indexOf("update public.staff_sessions set last_seen_at");
    expect(update).toBeGreaterThan(touch.indexOf("'idle'::text"));
    expect(update).toBeGreaterThan(touch.indexOf("'limit'::text"));
    expect(fn("start_staff_session")).toMatch(/not_staff/);
  });
  it("ends a person's other sessions when a new one starts, and checks the proof for every live session", () => {
    expect(fn("start_staff_session")).toContain("delete from public.staff_sessions where staff_id = v_staff and session_id <> p_session_id;");
    expect(fn("staff_session_live")).toContain("public.staff_proof_ok(q.session_id)");
    const touch = fn("touch_staff_session");
    expect(touch.indexOf("not public.staff_proof_ok(v_sid)")).toBeGreaterThan(touch.indexOf("'idle'::text"));
    expect(touch.indexOf("update public.staff_sessions set last_seen_at")).toBeGreaterThan(touch.indexOf("not public.staff_proof_ok(v_sid)"));
  });
  it("calculates the proof the way the server does: the same bucket, the same text, the same key", () => {
    const proofFn = fn("staff_proof_ok");
    expect(proofFn).toContain("floor(extract(epoch from now()) / 300)");
    expect(proofFn).toContain("p_session::text || ':' || v_bucket");
    expect(proofFn).toContain("(v_bucket - 1)");
    expect(proofFn).toContain("'x-staff-proof'");
    expect(migration).toContain("revoke all on function public.staff_proof_ok(uuid) from public, anon, authenticated;");
    expect(migration).toContain("revoke all on public.server_secrets from public, anon, authenticated;");
  });
  it("is the only place that decides who is staff: no other migration reads the second-step claim", () => {
    const allowed = new Set(["20261126000100_staff_and_catalogue.sql", "20261208000100_staff_session_limits.sql"]);
    for (const file of readdirSync("supabase/migrations")) {
      if (allowed.has(file)) continue;
      const code = readFileSync(`supabase/migrations/${file}`, "utf8").split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
      expect(code, file).not.toMatch(/'aal2'/);
    }
  });
});


describe("the staff request proof", () => {
  const KEY = "test-staff-proof-key-0123456789abcdef";
  const SESSION = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

  it("gives the value the database calculates for the same session, bucket and key", () => {
    // 5718 * 300 seconds is 1715400 seconds after the start of 1970, inside bucket 5718. The same value is checked in SQL.
    expect(proofBucket(5718 * 300 * 1000 + 12_345)).toBe(5718);
    expect(staffProof(KEY, SESSION, 5718 * 300 * 1000)).toBe("3a0bde528b933c184ede8c1c3c622fc079dfbf5159ada7d40a53de8e4e9ec339");
  });
  it("changes with the bucket, the session and the key, and stays the same inside one bucket", () => {
    const base = staffProof(KEY, SESSION, 1_000_000_000);
    expect(staffProof(KEY, SESSION, 1_000_000_000 + 60_000)).toBe(base);
    expect(staffProof(KEY, SESSION, 1_000_000_000 + 301_000)).not.toBe(base);
    expect(staffProof(KEY, "bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee", 1_000_000_000)).not.toBe(base);
    expect(staffProof(`${KEY}x`, SESSION, 1_000_000_000)).not.toBe(base);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
  });
  it("treats a blank key as not set and refuses a key that is set but too short", () => {
    expect(readProofKey(undefined)).toBeNull();
    expect(readProofKey("")).toBeNull();
    expect(readProofKey("   ")).toBeNull();
    expect(readProofKey(` ${KEY} `)).toBe(KEY);
    expect(() => readProofKey("short")).toThrow("STAFF_PROOF_KEY");
  });
  it("sends no header without a key or a session", () => {
    expect(proofHeaders(null, SESSION, 1)).toEqual({});
    expect(proofHeaders(KEY, null, 1)).toEqual({});
    expect(proofHeaders(KEY, SESSION, 5718 * 300 * 1000)).toEqual({ "x-staff-proof": staffProof(KEY, SESSION, 5718 * 300 * 1000) });
  });

  describe("working it out from the sign-in cookies", () => {
    const original = process.env.STAFF_PROOF_KEY;
    const base = (token: string | undefined) => ({ auth: { getSession: vi.fn(async () => ({ data: { session: token ? { access_token: token } : null } })) } }) as unknown as SupabaseClient;
    beforeEach(() => { process.env.STAFF_PROOF_KEY = KEY; });
    afterEach(() => { if (original === undefined) delete process.env.STAFF_PROOF_KEY; else process.env.STAFF_PROOF_KEY = original; });

    it("makes the proof for the session in the token", async () => {
      const out = await staffProofFor(base(jwt({ session_id: SESSION })), 5718 * 300 * 1000);
      expect(out).toEqual({ headers: { "x-staff-proof": staffProof(KEY, SESSION, 5718 * 300 * 1000) }, keyMissing: false });
    });
    it("says so when the key is not set, and sends nothing when there is no session", async () => {
      delete process.env.STAFF_PROOF_KEY;
      expect(await staffProofFor(base(jwt({ session_id: SESSION })))).toEqual({ headers: {}, keyMissing: true });
      process.env.STAFF_PROOF_KEY = "";
      expect(await staffProofFor(base(jwt({ session_id: SESSION })))).toEqual({ headers: {}, keyMissing: true });
      process.env.STAFF_PROOF_KEY = KEY;
      expect(await staffProofFor(base(undefined))).toEqual({ headers: {}, keyMissing: false });
      expect(await staffProofFor(base("not.a.token"))).toEqual({ headers: {}, keyMissing: false });
    });
  });

  it("is listed in the settings example and the leak check, and has a key generator", () => {
    expect(readFileSync(".env.example", "utf8")).toMatch(/^STAFF_PROOF_KEY=$/m);
    expect(readFileSync("scripts/check-secret-leak.mjs", "utf8")).toContain('["STAFF_PROOF_KEY", env.STAFF_PROOF_KEY]');
    expect(readFileSync("scripts/generate-staff-proof-key.mjs", "utf8")).toContain("server_secrets");
  });
});
