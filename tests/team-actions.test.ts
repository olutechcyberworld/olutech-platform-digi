import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryProvider } from "@/lib/email/memory";
import { StaffDbError } from "@/lib/staff/payments-db";

const mail = vi.hoisted(() => ({ provider: null as unknown, broken: false }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }) }));
vi.mock("@/lib/staff/context", () => ({ requireStaff: vi.fn() }));
vi.mock("@/lib/env/public", () => ({ getPublicEnv: () => ({ NEXT_PUBLIC_SITE_URL: "https://dh.test" }) }));
vi.mock("@/lib/email", () => ({ getEmailProvider: () => { if (mail.broken) throw new Error("not configured"); return mail.provider; } }));
vi.mock("@/lib/staff/team-db", () => ({ loadTeam: vi.fn(), registerStaff: vi.fn(), updateStaffAccess: vi.fn(), setStaffActive: vi.fn(), noteWelcome: vi.fn() }));

import { registerStaffAction, resendWelcomeAction, sendTestEmailAction, setActiveAction, updateStaffAction } from "@/app/staff/team/actions";
import { requireStaff } from "@/lib/staff/context";
import { loadTeam, noteWelcome, registerStaff, setStaffActive, updateStaffAccess } from "@/lib/staff/team-db";

const ID = "11111111-1111-4111-8111-111111111111";
const idle = { status: "idle" } as const;
const supabase = { who: "admin client" };
const admin = { id: "a-1", role: "admin", name: "Admin", email: "admin@staff.test" };
const fd = (o: Record<string, string | string[]>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x); return f; };
const good = { fullName: "Ngozi Eze", email: "ngozi@example.test", kind: "staff", access: ["operator:1"], languages: ["en"] };
const redirectTo = async (p: Promise<unknown>) => (await p.then(() => "no redirect", (e: Error) => e.message));
const person = { id: ID, email: "ngozi@example.test", fullName: "Ngozi Eze", isAdmin: false, access: [{ role: "operator" as const, door: 1 as const }], languages: ["en"] };

let provider: ReturnType<typeof createMemoryProvider>;
beforeEach(() => {
  vi.clearAllMocks();
  provider = createMemoryProvider();
  mail.provider = provider; mail.broken = false;
  vi.mocked(requireStaff).mockResolvedValue({ supabase, staff: admin } as never);
});

describe("registerStaffAction", () => {
  it("refuses a bad form without touching the database", async () => {
    const r = await registerStaffAction(idle, fd({ ...good, access: [] }));
    expect(r).toEqual({ status: "error", message: expect.stringMatching(/at least one role/) });
    expect(registerStaff).not.toHaveBeenCalled();
    expect(provider.sent).toHaveLength(0);
  });
  it("passes a database refusal on as a plain message and sends no email", async () => {
    vi.mocked(registerStaff).mockRejectedValue(new StaffDbError("staff_register.email_is_customer"));
    const r = await registerStaffAction(idle, fd(good));
    expect(r).toEqual({ status: "error", message: expect.stringMatching(/customer account/) });
    expect(provider.sent).toHaveLength(0);
    expect(noteWelcome).not.toHaveBeenCalled();
  });
  it("registers, emails the person only, records the result, and goes back to the list", async () => {
    vi.mocked(registerStaff).mockResolvedValue(person);
    expect(await redirectTo(registerStaffAction(idle, fd(good)))).toBe("REDIRECT /staff/team?done=registered&mail=sent");
    expect(registerStaff).toHaveBeenCalledWith(supabase, { fullName: "Ngozi Eze", email: "ngozi@example.test", isAdmin: false, access: [{ role: "operator", door: 1 }], languages: ["en"] });
    expect(provider.sent.map((m) => [m.to, m.subject])).toEqual([["ngozi@example.test", expect.stringMatching(/added to the Olutech/)]]);
    expect(provider.sent[0].text).toContain("https://dh.test/staff/signin");
    expect(noteWelcome).toHaveBeenCalledWith(supabase, ID, true, undefined);
  });
  it("still registers when the email fails, records the failure code, and says so", async () => {
    vi.mocked(registerStaff).mockResolvedValue(person);
    mail.provider = { name: "x", send: async () => ({ ok: false, retryable: true, error: "resend:rate_limited" }) };
    expect(await redirectTo(registerStaffAction(idle, fd(good)))).toBe("REDIRECT /staff/team?done=registered&mail=failed&code=resend%3Arate_limited");
    expect(noteWelcome).toHaveBeenCalledWith(supabase, ID, false, "resend:rate_limited");
  });
  it("records that the email settings are missing rather than failing", async () => {
    vi.mocked(registerStaff).mockResolvedValue(person);
    mail.broken = true;
    expect(await redirectTo(registerStaffAction(idle, fd(good)))).toBe("REDIRECT /staff/team?done=registered&mail=failed&code=email_not_configured");
    expect(noteWelcome).toHaveBeenCalledWith(supabase, ID, false, "email_not_configured");
  });
});

describe("updateStaffAction", () => {
  const edit = { staffId: ID, fullName: "Ngozi Eze", kind: "staff", access: ["operator:2"], languages: ["en"] };
  it("needs a real person id and a valid form", async () => {
    expect((await updateStaffAction(idle, fd({ ...edit, staffId: "x" }))).status).toBe("error");
    expect((await updateStaffAction(idle, fd({ ...edit, access: [] }))).status).toBe("error");
    expect(updateStaffAccess).not.toHaveBeenCalled();
  });
  it("emails the person when their access changed, and reports work handed back", async () => {
    vi.mocked(updateStaffAccess).mockResolvedValue({ ...person, accessChanged: true, released: 2 });
    expect(await redirectTo(updateStaffAction(idle, fd(edit)))).toBe("REDIRECT /staff/team?done=updated&mail=sent&released=2");
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0].subject).toMatch(/has changed/);
  });
  it("sends nothing when only a name or language changed", async () => {
    vi.mocked(updateStaffAccess).mockResolvedValue({ ...person, accessChanged: false, released: 0 });
    expect(await redirectTo(updateStaffAction(idle, fd(edit)))).toBe("REDIRECT /staff/team?done=updated");
    expect(provider.sent).toHaveLength(0);
  });
  it("passes a refusal on, such as an admin changing themselves", async () => {
    vi.mocked(updateStaffAccess).mockRejectedValue(new StaffDbError("staff_update.cannot_change_self"));
    expect(await updateStaffAction(idle, fd(edit))).toEqual({ status: "error", message: expect.stringMatching(/cannot change your own access/) });
  });
});

describe("setActiveAction", () => {
  it("deactivates and reports handed-back work, reactivates, and passes refusals on", async () => {
    vi.mocked(setStaffActive).mockResolvedValue({ released: 3 });
    expect(await redirectTo(setActiveAction(idle, fd({ staffId: ID, active: "false" })))).toBe("REDIRECT /staff/team?done=deactivated&released=3");
    expect(setStaffActive).toHaveBeenLastCalledWith(supabase, ID, false);
    vi.mocked(setStaffActive).mockResolvedValue({ released: 0 });
    expect(await redirectTo(setActiveAction(idle, fd({ staffId: ID, active: "true" })))).toBe("REDIRECT /staff/team?done=activated");
    vi.mocked(setStaffActive).mockRejectedValue(new StaffDbError("staff_set_active.cannot_change_self"));
    expect((await setActiveAction(idle, fd({ staffId: ID, active: "false" }))).status).toBe("error");
    expect((await setActiveAction(idle, fd({ staffId: "nope", active: "false" }))).status).toBe("error");
    // A missing or odd value is refused. It must never be read as "deactivate".
    vi.mocked(setStaffActive).mockClear();
    for (const active of [undefined, "", "yes", "FALSE", "1"]) {
      const r = await setActiveAction(idle, fd(active === undefined ? { staffId: ID } : { staffId: ID, active }));
      expect(r.status, String(active)).toBe("error");
    }
    expect(setStaffActive).not.toHaveBeenCalled();
  });
});

describe("resendWelcomeAction", () => {
  it("sends the current access again and records it", async () => {
    vi.mocked(loadTeam).mockResolvedValue([{ ...person, active: true, hasSignedIn: false, welcomeSentAt: null, welcomeError: "x", createdAt: "2026-12-11T00:00:00Z", isSelf: false }]);
    expect(await redirectTo(resendWelcomeAction(idle, fd({ staffId: ID })))).toBe("REDIRECT /staff/team?done=resent&mail=sent");
    expect(provider.sent.map((m) => m.to)).toEqual(["ngozi@example.test"]);
    expect(noteWelcome).toHaveBeenCalledWith(supabase, ID, true, undefined);
  });
  it("says so when the person is not found, and passes a non-admin refusal on", async () => {
    vi.mocked(loadTeam).mockResolvedValue([]);
    expect((await resendWelcomeAction(idle, fd({ staffId: ID }))).status).toBe("error");
    vi.mocked(loadTeam).mockRejectedValue(new StaffDbError("team.not_allowed"));
    expect(await resendWelcomeAction(idle, fd({ staffId: ID }))).toEqual({ status: "error", message: expect.stringMatching(/Only an admin/) });
    expect(provider.sent).toHaveLength(0);
  });
});

describe("sendTestEmailAction", () => {
  it("sends to the admin's own address only, and names the provider", async () => {
    const m = await redirectTo(sendTestEmailAction(idle, fd({ to: "someone.else@example.test" })));
    expect(m).toMatch(/^REDIRECT \/staff\/team\?done=test&mail=sent&via=/);
    expect(provider.sent.map((x) => x.to)).toEqual(["admin@staff.test"]);
  });
  it("is refused to anyone who is not an admin", async () => {
    vi.mocked(requireStaff).mockResolvedValue({ supabase, staff: { ...admin, role: "operator" } } as never);
    expect(await sendTestEmailAction(idle, fd({}))).toEqual({ status: "error", message: expect.stringMatching(/Only an admin/) });
    expect(provider.sent).toHaveLength(0);
  });
});
