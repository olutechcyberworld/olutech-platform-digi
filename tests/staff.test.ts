import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAIM_REJECT_CODES } from "@/lib/payments/claim-db";
import { parseConfirmForm, parseCreditForm, parseReopenForm } from "@/lib/staff/forms";
import { staffErrorKey, staffErrorMessage } from "@/lib/staff/messages";
import { confirmPayment, loadQueue, loadReconciliation, loadUnmatchedCredits, recordBankCredit, reopenPayment, StaffDbError } from "@/lib/staff/payments-db";
import { decideStaffState, type StaffRow } from "@/lib/staff/state";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/staff/context", () => ({ requireStaff: vi.fn(), getStaffContext: vi.fn() }));
vi.mock("@/lib/staff/payments-db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/staff/payments-db")>()),
  recordBankCredit: vi.fn(), confirmPayment: vi.fn(), reopenPayment: vi.fn(),
}));

const UUID1 = "11111111-1111-4111-8111-111111111111";
const UUID2 = "22222222-2222-4222-8222-222222222222";
const LIVE = { live: true, reason: "live" } as const;
const staffRow: StaffRow = { id: "s1", role: "operator", full_name: "Ada Staff", email: "ada@staff.test", active: true };

describe("what a visitor to the staff area may see", () => {
  it("walks anonymous, not staff, enrol, verify, ready", () => {
    const base = { signedIn: true, staff: staffRow, level: "aal1" as const, verifiedTotpFactorIds: [] as string[] };
    expect(decideStaffState({ ...base, signedIn: false, staff: null, level: null })).toEqual({ state: "anonymous" });
    expect(decideStaffState({ ...base, staff: null })).toEqual({ state: "not_staff" });
    expect(decideStaffState({ ...base, staff: { ...staffRow, active: false } })).toEqual({ state: "not_staff" });
    expect(decideStaffState(base)).toEqual({ state: "needs_enrolment" });
    expect(decideStaffState({ ...base, verifiedTotpFactorIds: ["f1", "f2"] })).toEqual({ state: "needs_verification", factorId: "f1" });
    expect(decideStaffState({ ...base, level: "aal2", verifiedTotpFactorIds: ["f1"], session: LIVE })).toEqual({
      state: "ready", staff: { id: "s1", role: "operator", name: "Ada Staff", email: "ada@staff.test" },
    });
  });
  it("never reaches ready without the second step, whatever else is true", () => {
    for (const role of ["admin", "operator", "reviewer"] as const) {
      for (const level of ["aal1", null] as const) {
        expect(decideStaffState({ signedIn: true, staff: { ...staffRow, role }, level, verifiedTotpFactorIds: ["f"] }).state).not.toBe("ready");
      }
    }
  });
  it("treats a verified code as not enough: the staff session must also be live", () => {
    const base = { signedIn: true, staff: staffRow, level: "aal2" as const, verifiedTotpFactorIds: ["f1"] };
    expect(decideStaffState({ ...base, session: { live: false, reason: "idle" } })).toEqual({ state: "session_ended", reason: "idle" });
    expect(decideStaffState({ ...base, session: { live: false, reason: "limit" } })).toEqual({ state: "session_ended", reason: "limit" });
    expect(decideStaffState({ ...base, session: { live: false, reason: "none" } })).toEqual({ state: "session_ended", reason: "none" });
    // No answer from the database is never read as live.
    expect(decideStaffState({ ...base })).toEqual({ state: "session_ended", reason: "none" });
    expect(decideStaffState({ ...base, session: null })).toEqual({ state: "session_ended", reason: "none" });
    // A session that is not live but claims reason "live" is still refused, whatever the reason says.
    expect(decideStaffState({ ...base, session: { live: false, reason: "live" } })).toEqual({ state: "session_ended", reason: "none" });
  });
  it("falls back to the email when a staff member has no name", () => {
    const r = decideStaffState({ signedIn: true, staff: { ...staffRow, full_name: "  " }, level: "aal2", verifiedTotpFactorIds: [], session: LIVE });
    expect(r).toMatchObject({ state: "ready", staff: { name: "ada@staff.test" } });
  });
});

describe("the contract between the database functions and the screens", () => {
  // Later migrations replace some of these functions, so the codes come from every migration that raises them.
  const sql = ["20261205000100_payments_and_staff_access.sql", "20261207000100_underpayment_settlement.sql"]
    .map((f) => readFileSync(`supabase/migrations/${f}`, "utf8"))
    .join("\n");
  const raised = [...sql.matchAll(/raise exception '([a-z_]+): ([a-z_]+)'/g)].map((m) => ({ fn: m[1], reason: m[2] }));
  it("finds codes for every function in the migration, so a renamed prefix cannot empty this check", () => {
    expect([...new Set(raised.map((r) => r.fn))].sort()).toEqual(
      ["claim_payment", "confirm_payment", "confirm_topup", "payments", "reconciliation", "record_bank_credit", "refund_request", "refunds", "reopen_payment"],
    );
  });
  it("gives every staff-side code a plain message, so a refusal is never shown as the generic one", () => {
    const staffSide = raised.filter((r) => r.fn !== "claim_payment" && r.fn !== "refund_request");
    for (const r of staffSide) {
      const key = staffErrorKey(`${r.fn}: ${r.reason}`);
      expect(key, `${r.fn}: ${r.reason}`).toBe(`${r.fn}.${r.reason}`);
      expect(staffErrorMessage(key)).not.toBe(staffErrorMessage(null));
    }
  });
  it("lists every claim_payment code the customer screens handle", () => {
    const claimCodes = new Set(raised.filter((r) => r.fn === "claim_payment").map((r) => r.reason));
    for (const code of claimCodes) expect(CLAIM_REJECT_CODES as readonly string[], code).toContain(code);
    for (const code of CLAIM_REJECT_CODES) expect(claimCodes, code).toContain(code);
  });
  it("shows the generic message for anything it does not know", () => {
    expect(staffErrorKey("something else entirely")).toBeNull();
    expect(staffErrorKey("confirm_payment: made_up")).toBeNull();
    expect(staffErrorMessage(null)).toMatch(/try again/);
    expect(staffErrorMessage("nope")).toBe(staffErrorMessage(null));
  });
});

describe("staff form parsing", () => {
  const NOW = new Date("2026-12-05T12:00:00Z");
  const credit = { amount: "5,000", creditedAt: "2026-12-05T10:00", senderName: "  ADA  OBI ", narration: "", bankReference: " BNK-1 " };
  it("accepts a clear credit and tidies optional fields", () => {
    const r = parseCreditForm(credit, NOW);
    expect(r).toMatchObject({ ok: true, value: { amountMinor: 500000, senderName: "ADA OBI", narration: null, bankReference: "BNK-1" } });
  });
  it("refuses a credit with a bad amount, time or oversized text", () => {
    expect(parseCreditForm({ ...credit, amount: "x" }, NOW).ok).toBe(false);
    expect(parseCreditForm({ ...credit, creditedAt: "" }, NOW).ok).toBe(false);
    expect(parseCreditForm({ ...credit, creditedAt: "2026-12-09T10:00" }, NOW)).toMatchObject({ ok: false, message: expect.stringMatching(/future/) });
    expect(parseCreditForm({ ...credit, senderName: "x".repeat(121) }, NOW).ok).toBe(false);
    expect(parseCreditForm({ ...credit, narration: "x".repeat(301) }, NOW).ok).toBe(false);
    expect(parseCreditForm({ ...credit, bankReference: "x".repeat(81) }, NOW).ok).toBe(false);
  });
  it("needs real ids to confirm, and a real reason to reopen", () => {
    expect(parseConfirmForm({ paymentId: UUID1, creditId: UUID2 })).toEqual({ ok: true, value: { paymentId: UUID1, creditId: UUID2 } });
    expect(parseConfirmForm({ paymentId: "nope", creditId: UUID2 }).ok).toBe(false);
    expect(parseConfirmForm({ paymentId: UUID1, creditId: "" }).ok).toBe(false);
    expect(parseConfirmForm({ paymentId: UUID1 }).ok).toBe(false);
    expect(parseReopenForm({ paymentId: UUID1, reason: "  customer paid late  " })).toEqual({ ok: true, value: { paymentId: UUID1, reason: "customer paid late" } });
    expect(parseReopenForm({ paymentId: UUID1, reason: "no" }).ok).toBe(false);
    expect(parseReopenForm({ paymentId: UUID1, reason: "x".repeat(301) }).ok).toBe(false);
    expect(parseReopenForm({ paymentId: "bad", reason: "a good reason" }).ok).toBe(false);
  });
});

function fakeRpc(result: { data?: unknown; error?: { message: string; code?: string } | null }) {
  const calls: { fn: string; args: unknown }[] = [];
  const client = { rpc: async (fn: string, args?: unknown) => { calls.push({ fn, args }); return { data: result.data ?? null, error: result.error ?? null }; } } as unknown as SupabaseClient;
  return { client, calls };
}

describe("the staff database wrappers", () => {
  afterEach(() => vi.restoreAllMocks());
  const real = () => vi.importActual<typeof import("@/lib/staff/payments-db")>("@/lib/staff/payments-db");
  const queueRow = {
    payment_id: UUID1, payment_reference: "PAY-ABCD2345", ticket_reference: "DH-7K4M2", is_test: false, status: "awaiting_confirmation", currency: "NGN",
    amount_expected_minor: 500000, amount_claimed_minor: 500000, sender_name: "Ada Obi", claimed_paid_at: "2026-12-05T10:00:00Z", created_at: "2026-12-05T09:00:00Z",
    expires_at: "2026-12-08T09:00:00Z", assignee_id: null,
    amount_received_minor: null, settle_by: null, topup_claimed_at: null, refund_status: null, settle_passed: false, claim_overdue: false,
  };
  it("reads the queue, credits and reconciliation, and refuses a row of the wrong shape", async () => {
    const { loadQueue: lq, loadUnmatchedCredits: lc, loadReconciliation: lr } = await real();
    expect(await lq(fakeRpc({ data: [queueRow] }).client)).toHaveLength(1);
    expect(await lq(fakeRpc({ data: null }).client)).toEqual([]);
    await expect(lq(fakeRpc({ data: [{ ...queueRow, amount_expected_minor: "500000" }] }).client)).rejects.toThrow();
    expect(await lc(fakeRpc({ data: [{ credit_id: UUID2, credited_at: "2026-12-05T10:00:00Z", amount_minor: 1, currency: "NGN", sender_name: null, narration: null, bank_reference: null }] }).client)).toHaveLength(1);
    const { client, calls } = fakeRpc({ data: [] });
    await lr(client, "2026-12-01", "2026-12-05");
    expect(calls[0]).toEqual({ fn: "staff_reconciliation", args: { p_from: "2026-12-01", p_to: "2026-12-05" } });
  });
  it("sends exactly the arguments the functions expect", async () => {
    const r = await real();
    const a = fakeRpc({ data: UUID1 });
    expect(await r.recordBankCredit(a.client, { amountMinor: 500000, creditedAt: new Date("2026-12-05T10:00:00Z"), senderName: "ADA", narration: null, bankReference: "B1" })).toBe(UUID1);
    expect(a.calls[0]).toEqual({ fn: "record_bank_credit", args: { p_credited_at: "2026-12-05T10:00:00.000Z", p_amount_minor: 500000, p_sender_name: "ADA", p_narration: null, p_bank_reference: "B1" } });
    const b = fakeRpc({ data: [{ out_status: "paid", out_amount_received_minor: 500000, out_amount_expected_minor: 500000 }] });
    expect(await r.confirmPayment(b.client, UUID1, UUID2)).toEqual({ status: "paid", receivedMinor: 500000, expectedMinor: 500000 });
    expect(b.calls[0]).toEqual({ fn: "confirm_payment", args: { p_payment_id: UUID1, p_bank_credit_id: UUID2 } });
    const c = fakeRpc({ data: "2026-12-08T09:00:00Z" });
    expect(await r.reopenPayment(c.client, UUID1, "customer paid late")).toBe("2026-12-08T09:00:00Z");
    expect(c.calls[0]).toEqual({ fn: "reopen_payment", args: { p_payment_id: UUID1, p_reason: "customer paid late" } });
  });
  it("carries a known refusal as a key, and hides anything else behind a logged error code", async () => {
    const r = await real();
    const known = await r.confirmPayment(fakeRpc({ error: { message: "confirm_payment: credit_already_used" } }).client, UUID1, UUID2).catch((e) => e);
    expect(known).toBeInstanceOf(r.StaffDbError);
    expect(known.key).toBe("confirm_payment.credit_already_used");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const unknown = await r.confirmPayment(fakeRpc({ error: { message: 'duplicate key value violates unique constraint, Key (sender_name)=(Ada Obi)', code: "23505" } }).client, UUID1, UUID2).catch((e) => e);
    expect(unknown.key).toBeNull();
    expect(log).toHaveBeenCalledWith("staff database call failed", { code: "23505" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("Ada");
  });
});

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/staff/context";
import { confirmPaymentAction, recordCreditAction, reopenPaymentAction } from "@/app/staff/payments/actions";

describe("the staff server actions", () => {
  const idle = { status: "idle" } as const;
  const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
  const supabase = { who: "staff client" };
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireStaff).mockResolvedValue({ supabase, staff: { id: "s1", role: "operator", name: "Ada", email: "a@s.test" } } as never);
  });

  it("send a caller who is not fully signed in away before reading anything or touching the database", async () => {
    vi.mocked(requireStaff).mockRejectedValue(new Error("REDIRECT /staff/mfa"));
    await expect(confirmPaymentAction(idle, fd({ paymentId: UUID1, creditId: UUID2 }))).rejects.toThrow("REDIRECT /staff/mfa");
    await expect(recordCreditAction(idle, fd({ amount: "5000", creditedAt: "2026-12-05T10:00" }))).rejects.toThrow("REDIRECT /staff/mfa");
    await expect(reopenPaymentAction(idle, fd({ paymentId: UUID1, reason: "customer paid late" }))).rejects.toThrow("REDIRECT /staff/mfa");
    expect(confirmPayment).not.toHaveBeenCalled();
    expect(recordBankCredit).not.toHaveBeenCalled();
    expect(reopenPayment).not.toHaveBeenCalled();
  });
  it("confirm with the signed-in staff member's own client, then show the outcome", async () => {
    vi.mocked(confirmPayment).mockResolvedValue({ status: "overpaid", receivedMinor: 600000, expectedMinor: 500000 });
    await expect(confirmPaymentAction(idle, fd({ paymentId: UUID1, creditId: UUID2 }))).rejects.toThrow("REDIRECT /staff/payments?done=overpaid");
    expect(confirmPayment).toHaveBeenCalledWith(supabase, UUID1, UUID2);
    expect(revalidatePath).toHaveBeenCalledWith("/staff/payments");
    vi.mocked(confirmPayment).mockResolvedValue({ status: "underpaid", receivedMinor: 1, expectedMinor: 2 });
    await expect(confirmPaymentAction(idle, fd({ paymentId: UUID1, creditId: UUID2 }))).rejects.toThrow("done=underpaid");
    vi.mocked(confirmPayment).mockResolvedValue({ status: "paid", receivedMinor: 2, expectedMinor: 2 });
    await expect(confirmPaymentAction(idle, fd({ paymentId: UUID1, creditId: UUID2 }))).rejects.toThrow("done=paid");
  });
  it("return a refusal as a plain message and do not redirect", async () => {
    vi.mocked(confirmPayment).mockRejectedValue(new StaffDbError("confirm_payment.credit_already_used"));
    expect(await confirmPaymentAction(idle, fd({ paymentId: UUID1, creditId: UUID2 }))).toEqual({ status: "error", message: staffErrorMessage("confirm_payment.credit_already_used") });
    vi.mocked(confirmPayment).mockRejectedValue(new Error("boom"));
    expect(await confirmPaymentAction(idle, fd({ paymentId: UUID1, creditId: UUID2 }))).toEqual({ status: "error", message: staffErrorMessage(null) });
    expect(redirect).not.toHaveBeenCalled();
  });
  it("check the form first and make no database call for a bad one", async () => {
    expect(await confirmPaymentAction(idle, fd({ paymentId: "nope", creditId: UUID2 }))).toMatchObject({ status: "error" });
    expect(await reopenPaymentAction(idle, fd({ paymentId: UUID1, reason: "no" }))).toMatchObject({ status: "error" });
    expect(await recordCreditAction(idle, fd({ amount: "abc", creditedAt: "2026-12-05T10:00" }))).toMatchObject({ status: "error" });
    expect(confirmPayment).not.toHaveBeenCalled();
    expect(reopenPayment).not.toHaveBeenCalled();
    expect(recordBankCredit).not.toHaveBeenCalled();
  });
  it("record a credit and reopen a payment through the staff member's own client", async () => {
    vi.mocked(recordBankCredit).mockResolvedValue(UUID1);
    await expect(recordCreditAction(idle, fd({ amount: "5,000", creditedAt: "2026-01-02T10:00", senderName: "ADA", bankReference: "B1" }))).rejects.toThrow("REDIRECT /staff/payments?done=credit");
    expect(recordBankCredit).toHaveBeenCalledWith(supabase, expect.objectContaining({ amountMinor: 500000, senderName: "ADA", bankReference: "B1" }));
    vi.mocked(reopenPayment).mockResolvedValue("2026-12-08T09:00:00Z");
    await expect(reopenPaymentAction(idle, fd({ paymentId: UUID1, reason: "customer paid late" }))).rejects.toThrow("REDIRECT /staff/payments?done=reopened");
    expect(reopenPayment).toHaveBeenCalledWith(supabase, UUID1, "customer paid late");
  });
});

void loadQueue; void loadReconciliation; void loadUnmatchedCredits;
