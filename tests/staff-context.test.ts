import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { staffProof } from "@/lib/staff/proof";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }) }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { getSessionUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getStaffContext, requireStaff } from "@/lib/staff/context";

const KEY = "test-staff-proof-key-0123456789abcdef";
const SID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const token = `h.${Buffer.from(JSON.stringify({ session_id: SID })).toString("base64url")}.s`;
const STAFF = { id: "s1", role: "admin", full_name: "Ada", email: "a@s.test", active: true };
const touchRow = (o: Record<string, unknown> = {}) => [{ out_live: true, out_idle_seconds: 600, out_limit_seconds_left: 14000, out_reason: "live", ...o }];

/** A base client as the cookie session gives it, and the client built with the proof, each recording its calls. */
function clients(opts: { staff?: unknown; level?: "aal1" | "aal2"; touch?: unknown[] } = {}) {
  const staffClient = { rpc: vi.fn(async () => ({ data: opts.touch ?? touchRow(), error: null })) };
  const base = {
    from: vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: opts.staff === undefined ? STAFF : opts.staff }) }) }) })),
    rpc: vi.fn(async () => ({ data: touchRow(), error: null })),
    auth: {
      getSession: vi.fn(async () => ({ data: { session: { access_token: token } } })),
      mfa: {
        getAuthenticatorAssuranceLevel: vi.fn(async () => ({ data: { currentLevel: opts.level ?? "aal2" } })),
        listFactors: vi.fn(async () => ({ data: { all: [{ id: "f1", factor_type: "totp", status: "verified" }] } })),
      },
    },
  };
  vi.mocked(getSessionUser).mockResolvedValue({ supabase: base, user: { id: "u1" } } as never);
  vi.mocked(createClient).mockResolvedValue(staffClient as never);
  return { base, staffClient };
}

describe("the staff context", () => {
  const original = process.env.STAFF_PROOF_KEY;
  beforeEach(() => { vi.clearAllMocks(); process.env.STAFF_PROOF_KEY = KEY; });
  afterEach(() => { vi.restoreAllMocks(); if (original === undefined) delete process.env.STAFF_PROOF_KEY; else process.env.STAFF_PROOF_KEY = original; });

  it("builds the staff client with the server's proof and runs the session check, and every later staff call, through it", async () => {
    vi.spyOn(Date, "now").mockReturnValue(5718 * 300 * 1000 + 5000);
    const { base, staffClient } = clients();
    const { supabase, state } = await getStaffContext();
    expect(state).toMatchObject({ state: "ready" });
    expect(createClient).toHaveBeenCalledWith({ headers: { "x-staff-proof": staffProof(KEY, SID, 5718 * 300 * 1000) } });
    expect(supabase).toBe(staffClient);
    expect(staffClient.rpc).toHaveBeenCalledWith("touch_staff_session");
    expect(base.rpc).not.toHaveBeenCalled();
  });

  it("does not build one before the second step is complete, because there is nothing to prove yet", async () => {
    const { base } = clients({ level: "aal1" });
    const { supabase, state } = await getStaffContext();
    expect(state).toMatchObject({ state: "needs_verification" });
    expect(createClient).not.toHaveBeenCalled();
    expect(supabase).toBe(base);
    expect(base.rpc).not.toHaveBeenCalled();
  });

  it("does nothing for an account that is not staff, or a staff account that is switched off", async () => {
    for (const staff of [null, { ...STAFF, active: false }]) {
      vi.clearAllMocks();
      const { base } = clients({ staff });
      const { state } = await getStaffContext();
      expect(state.state === "ready").toBe(false);
      expect(createClient).not.toHaveBeenCalled();
      expect(base.rpc).not.toHaveBeenCalled();
    }
  });

  it("sends a session the database calls dead to the sign-out route, with the reason, and never treats it as ready", async () => {
    for (const reason of ["idle", "limit", "none"] as const) {
      clients({ touch: touchRow({ out_live: false, out_reason: reason, out_limit_seconds_left: 0 }) });
      await expect(requireStaff()).rejects.toThrow(`REDIRECT /staff/session-ended?reason=${reason}`);
    }
  });

  it("logs the cause when only the proof was refused, and sends the person to sign in again", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    clients({ touch: touchRow({ out_live: false, out_reason: "proof", out_limit_seconds_left: 0 }) });
    await expect(requireStaff()).rejects.toThrow("REDIRECT /staff/session-ended?reason=none");
    expect(log.mock.calls.flat().join(" ")).toContain("its proof was not accepted");
  });

  it("explains a missing key in the log and sends no proof at all", async () => {
    delete process.env.STAFF_PROOF_KEY;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { base } = clients({ touch: touchRow({ out_live: false, out_reason: "proof", out_limit_seconds_left: 0 }) });
    base.rpc.mockResolvedValue({ data: touchRow({ out_live: false, out_reason: "proof", out_limit_seconds_left: 0 }), error: null });
    await expect(requireStaff()).rejects.toThrow("REDIRECT /staff/session-ended?reason=none");
    expect(createClient).not.toHaveBeenCalled();
    expect(log.mock.calls.flat().join(" ")).toContain("STAFF_PROOF_KEY is not set");
  });

  it("stops with a clear message when the key is set but too short", async () => {
    process.env.STAFF_PROOF_KEY = "short";
    clients();
    await expect(getStaffContext()).rejects.toThrow("STAFF_PROOF_KEY must be at least 32 characters");
  });
});
