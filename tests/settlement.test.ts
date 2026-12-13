import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toPgBytea } from "@/lib/crypto/bytea";
import { createSensitiveCodec, parseKeyRing, type SensitiveCodec } from "@/lib/crypto/sensitive";
import { getMessages } from "@/lib/i18n";
import { parseRefundForm, REFUND_DETAILS_FIELD } from "@/lib/payments/refund";
import { openRefundDetails, refundRejectionFromMessage, REFUND_REJECT_CODES, RefundRejectedError } from "@/lib/payments/refund-db";
import { parseRefundIdForm, parseRefundPaidForm } from "@/lib/staff/forms";
import { staffErrorKey, staffErrorMessage } from "@/lib/staff/messages";

const codec: SensitiveCodec = createSensitiveCodec(parseKeyRing({ SENSITIVE_DATA_KEY: `k1:${Buffer.alloc(32, 7).toString("base64")}` }));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }) }));
vi.mock("@/lib/auth/customer", () => ({ getCurrentCustomer: vi.fn() }));
vi.mock("@/lib/staff/context", () => ({ requireStaff: vi.fn(), getStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/crypto/config", () => ({ getSensitiveCodec: () => codec }));
vi.mock("@/lib/payments/refund-db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/payments/refund-db")>()),
  requestRefund: vi.fn(), withdrawRefund: vi.fn(),
}));
vi.mock("@/lib/staff/payments-db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/staff/payments-db")>()),
  confirmTopup: vi.fn(), refundForPayout: vi.fn(), recordRefundPaid: vi.fn(),
}));

import { getCurrentCustomer } from "@/lib/auth/customer";
import { requireStaff } from "@/lib/staff/context";
import { confirmTopup, recordRefundPaid, refundForPayout, StaffDbError } from "@/lib/staff/payments-db";
import { createAdminClient } from "@/lib/supabase/admin";
import { requestRefundAction, withdrawRefundAction } from "@/app/account/requests/[reference]/settlement-actions";
import { confirmTopupAction, recordRefundPaidAction, revealRefundAccountAction } from "@/app/staff/payments/actions";

const UUID1 = "11111111-1111-4111-8111-111111111111";
const UUID2 = "22222222-2222-4222-8222-222222222222";
const TICKET = "33333333-3333-4333-8333-333333333333";
const OTHER_TICKET = "44444444-4444-4444-8444-444444444444";
const GOOD = { accountName: "  Ada   Obi ", accountNumber: "0123 456-789", bankName: " Example Bank " };
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const migration = readFileSync("supabase/migrations/20261207000100_underpayment_settlement.sql", "utf8");
// The staff payment queue was last redefined by the scheduled-jobs migration (it gained claim_overdue).
const jobsMigration = readFileSync("supabase/migrations/20261210000100_scheduled_jobs.sql", "utf8");

function fnText(name: string): string {
  const start = migration.indexOf(`create or replace function public.${name}(`);
  expect(start, `function ${name} in the migration`).toBeGreaterThan(-1);
  return migration.slice(start, migration.indexOf("grant execute on function", start));
}

describe("the refund account form", () => {
  it("tidies a good entry: spaces collapsed, spaces and dashes removed from the number", () => {
    expect(parseRefundForm(GOOD)).toEqual({ ok: true, value: { accountName: "Ada Obi", accountNumber: "0123456789", bankName: "Example Bank" } });
  });
  it("reports each field on its own and never accepts a number that is not ten digits", () => {
    const r = parseRefundForm({ accountName: "", accountNumber: "12345", bankName: "x" });
    expect(r).toEqual({ ok: false, errors: { accountName: "required", accountNumber: "invalid_account_number", bankName: "too_short" } });
    for (const bad of ["", "12345678901", "01234567ab", "0123456789 0", "٠١٢٣٤٥٦٧٨٩"]) {
      expect(parseRefundForm({ ...GOOD, accountNumber: bad }).ok, bad).toBe(false);
    }
    expect(parseRefundForm({ ...GOOD, accountName: "x".repeat(121) })).toMatchObject({ ok: false, errors: { accountName: "too_long" } });
    expect(parseRefundForm({ ...GOOD, bankName: "x".repeat(81) })).toMatchObject({ ok: false, errors: { bankName: "too_long" } });
    expect(parseRefundForm({})).toMatchObject({ ok: false });
    expect(parseRefundForm({ accountName: 5, accountNumber: {}, bankName: null })).toMatchObject({ ok: false });
  });
  it("has a plain message for every field problem", () => {
    const m = getMessages().services.request.settle.refundErrors;
    for (const code of ["required", "too_short", "too_long", "invalid_account_number"] as const) expect(m[code]).toMatch(/\S/);
  });
});

describe("sealing and opening a refund account", () => {
  afterEach(() => vi.restoreAllMocks());
  const rpc = (result: { data?: unknown; error?: { message: string; code?: string } | null }) => {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    const client = { rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data: result.data ?? null, error: result.error ?? null }; } } as unknown as SupabaseClient;
    return { client, calls };
  };
  const details = { accountName: "Ada Obi", accountNumber: "0123456789", bankName: "Example Bank" };
  // The module is mocked for the action tests below, so the real functions are loaded here.
  const real = () => vi.importActual<typeof import("@/lib/payments/refund-db")>("@/lib/payments/refund-db");

  it("sends only ciphertext to the database, bound to the ticket, and opens again for that ticket alone", async () => {
    const { client, calls } = rpc({ data: [{ out_refund_status: "requested", out_amount_minor: 250000 }] });
    const out = await (await real()).requestRefund(client, codec, { customerId: UUID1, ticketId: TICKET, ticketReference: "DH-7K4M2", details });
    expect(out).toEqual({ status: "requested", amountMinor: 250000 });
    expect(calls[0].fn).toBe("request_refund");
    expect(Object.keys(calls[0].args).sort()).toEqual(["p_ciphertext", "p_customer_id", "p_key_id", "p_ticket_reference"]);
    const sent = JSON.stringify(calls[0].args);
    for (const secret of ["Ada Obi", "0123456789", "Example Bank"]) expect(sent).not.toContain(secret);
    expect(calls[0].args.p_key_id).toBe("k1");
    const hex = String(calls[0].args.p_ciphertext);
    expect(hex).toMatch(/^\\x[0-9a-f]+$/);
    const bytes = Uint8Array.from(Buffer.from(hex.slice(2), "hex"));
    expect(await openRefundDetails(codec, { ticketId: TICKET, ciphertext: bytes, keyId: "k1" })).toEqual(details);
    await expect(openRefundDetails(codec, { ticketId: OTHER_TICKET, ciphertext: bytes, keyId: "k1" })).rejects.toThrow();
  });
  it("binds to the refund field, so an answer sealed for a form field cannot be opened as a refund account", async () => {
    const sealed = await codec.encrypt({ ticketId: TICKET, fieldKey: "personal.nin", value: { ...details } });
    await expect(openRefundDetails(codec, { ticketId: TICKET, ciphertext: sealed.ciphertext, keyId: sealed.keyId })).rejects.toThrow();
    expect(REFUND_DETAILS_FIELD).toBe("refund.details");
  });
  it("refuses an opened value of the wrong shape", async () => {
    const sealed = await codec.encrypt({ ticketId: TICKET, fieldKey: REFUND_DETAILS_FIELD, value: { accountName: "A" } });
    await expect(openRefundDetails(codec, { ticketId: TICKET, ciphertext: sealed.ciphertext, keyId: sealed.keyId })).rejects.toThrow();
  });
  it("carries a known refusal as a code and logs only the error code of anything else", async () => {
    const r = await real();
    const known = await r.requestRefund(rpc({ error: { message: "refund_request: already_requested" } }).client, codec, { customerId: UUID1, ticketId: TICKET, ticketReference: "DH-1", details }).catch((e) => e);
    expect(known).toBeInstanceOf(r.RefundRejectedError);
    expect(known.code).toBe("already_requested");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const unknown = await r.requestRefund(rpc({ error: { message: "duplicate key value (account_number)=(0123456789)", code: "23505" } }).client, codec, { customerId: UUID1, ticketId: TICKET, ticketReference: "DH-1", details }).catch((e) => e);
    expect(unknown).not.toBeInstanceOf(r.RefundRejectedError);
    expect(String(unknown.message)).not.toContain("0123456789");
    expect(log).toHaveBeenCalledWith("request_refund failed", { code: "23505" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("0123456789");
  });
  it("withdraws with the customer id and reference, and maps a refusal", async () => {
    const r = await real();
    const a = rpc({ data: "withdrawn" });
    await r.withdrawRefund(a.client, { customerId: UUID1, ticketReference: "DH-1" });
    expect(a.calls[0]).toEqual({ fn: "withdraw_refund_request", args: { p_customer_id: UUID1, p_ticket_reference: "DH-1" } });
    const err = await r.withdrawRefund(rpc({ error: { message: "refund_request: no_open_request" } }).client, { customerId: UUID1, ticketReference: "DH-1" }).catch((e) => e);
    expect(err).toBeInstanceOf(r.RefundRejectedError);
    expect(refundRejectionFromMessage("nothing known")).toBeNull();
    expect(refundRejectionFromMessage("refund_request: made_up")).toBeNull();
  });
});

describe("the contract between the settlement functions and the screens", () => {
  it("lists exactly the refund_request codes the migration raises, so a new code cannot reach a customer unexplained", () => {
    const raised = [...migration.matchAll(/raise exception 'refund_request: ([a-z_]+)'/g)].map((m) => m[1]);
    expect([...new Set(raised)].sort()).toEqual([...REFUND_REJECT_CODES].sort());
    const m = getMessages().services.request.settle.rejections as Record<string, string>;
    for (const code of [...REFUND_REJECT_CODES, "unexpected"]) expect(m[code], code).toMatch(/\S/);
  });
  it("gives every staff-side refund and top-up refusal its own plain message", () => {
    const raised = [...migration.matchAll(/raise exception '(refunds|confirm_topup): ([a-z_]+)'/g)].map((m) => `${m[1]}.${m[2]}`);
    expect(new Set(raised).size).toBeGreaterThanOrEqual(11);
    for (const key of new Set(raised)) {
      expect(staffErrorKey(key.replace(".", ": ")), key).toBe(key);
      expect(staffErrorMessage(key)).not.toBe(staffErrorMessage(null));
    }
  });
  it("keeps the columns of the two queues in step with what the screens read", async () => {
    const real = await vi.importActual<typeof import("@/lib/staff/payments-db")>("@/lib/staff/payments-db");
    const columns = (fn: string, source = migration) => {
      const text = source.slice(source.indexOf(`function public.${fn}()`));
      const body = text.slice(text.indexOf("returns table (") + 15, text.indexOf(")\nlanguage"));
      return body.split(",").map((c) => c.trim().split(/\s+/)[0]).sort();
    };
    const t = "2026-12-07T10:00:00Z";
    const queueRow = {
      payment_id: UUID1, payment_reference: "PAY-1", ticket_reference: "DH-1", is_test: false, status: "underpaid", currency: "NGN", amount_expected_minor: 500000,
      amount_claimed_minor: null, sender_name: null, claimed_paid_at: null, created_at: t, expires_at: t, assignee_id: null,
      amount_received_minor: 300000, settle_by: t, topup_claimed_at: null, refund_status: null, settle_passed: false, claim_overdue: false,
    };
    const refundRow = { refund_id: UUID2, ticket_reference: "DH-1", payment_reference: "PAY-1", is_test: false, status: "requested", currency: "NGN", amount_minor: 300000, requested_at: t, has_details: true };
    expect(columns("staff_payment_queue", jobsMigration)).toEqual(Object.keys(queueRow).sort());
    expect(columns("staff_refund_queue")).toEqual(Object.keys(refundRow).sort());
    const client = (data: unknown) => ({ rpc: async () => ({ data, error: null }) }) as unknown as SupabaseClient;
    expect(await real.loadQueue(client([queueRow]))).toHaveLength(1);
    expect(await real.loadRefundQueue(client([refundRow]))).toHaveLength(1);
    await expect(real.loadQueue(client([{ ...queueRow, settle_passed: undefined }]))).rejects.toThrow();
    await expect(real.loadQueue(client([{ ...queueRow, claim_overdue: undefined }]))).rejects.toThrow();
    await expect(real.loadRefundQueue(client([{ ...refundRow, has_details: "yes" }]))).rejects.toThrow();
  });
  it("accepts every row kind the reconciliation can return, and no other", async () => {
    const real = await vi.importActual<typeof import("@/lib/staff/payments-db")>("@/lib/staff/payments-db");
    const text = migration.slice(migration.indexOf("function public.staff_reconciliation"));
    const kinds = [...text.slice(0, text.indexOf("grant execute")).matchAll(/select '([a-z_]+)'::text/g)].map((m) => m[1]);
    expect(kinds.sort()).toEqual(["confirmed", "open", "refund", "topup", "unmatched_credit"]);
    const base = { payment_reference: null, ticket_reference: null, is_test: null, status: null, currency: null, amount_expected_minor: null, amount_received_minor: null, sender_name: null, claimed_paid_at: null, confirmed_at: null, confirmed_by_name: null, credit_id: null, credited_at: null, credit_amount_minor: null, credit_sender_name: null, credit_narration: null, bank_reference: null };
    const client = (kind: string) => ({ rpc: async () => ({ data: [{ ...base, kind }], error: null }) }) as unknown as SupabaseClient;
    for (const kind of kinds) expect(await real.loadReconciliation(client(kind), "2026-12-01", "2026-12-05"), kind).toHaveLength(1);
    await expect(real.loadReconciliation(client("something_else"), "2026-12-01", "2026-12-05")).rejects.toThrow();
  });
  it("keeps the sealed refund account out of audit rows, events and table grants", () => {
    const request = fnText("request_refund");
    for (const call of request.match(/perform public\.audit\([^;]*;/g) ?? []) expect(call).not.toMatch(/cipher|details|p_key_id/i);
    for (const call of request.match(/insert into public\.ticket_events[^;]*;/g) ?? []) expect(call).not.toMatch(/cipher|details|p_key_id/i);
    const pay = fnText("record_refund_paid");
    expect(pay).toMatch(/details_ciphertext = null, details_key_id = null/);
    const grant = migration.match(/grant select \(([^)]*)\) on public\.refunds to authenticated;/)?.[1] ?? "";
    expect(grant).toMatch(/\bstatus\b/);
    expect(grant).not.toMatch(/details/);
    expect(migration).toMatch(/revoke select on public\.refunds from authenticated;/);
  });
  it("lets only the server layer call the functions that hold the sealed details", () => {
    for (const sig of ["request_refund(uuid, text, bytea, text)", "withdraw_refund_request(uuid, text)", "read_refund_details(uuid, uuid, text)"]) {
      expect(migration, sig).toContain(`grant execute on function public.${sig} to service_role;`);
      expect(migration, sig).toContain(`revoke all on function public.${sig} from public, anon, authenticated;`);
    }
    for (const sig of ["record_refund_paid(uuid, text)", "staff_refund_queue()", "refund_for_payout(uuid)"]) expect(fnText(sig.split("(")[0]) ).toMatch(/require_finance_admin\(\)/);
  });
});

describe("the customer refund actions", () => {
  const customerCtx = (rows: { id: string } | null) => ({
    supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: rows }) }) }) }) },
    user: { id: "u1" }, customer: { id: UUID1 },
  });
  const admin = { who: "admin client" };
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(getCurrentCustomer).mockResolvedValue(customerCtx({ id: TICKET }) as never);
    vi.mocked(createAdminClient).mockReturnValue(admin as never);
  });

  it("checks the form before reading the session or touching the database", async () => {
    const mod = await import("@/lib/payments/refund-db");
    const out = await requestRefundAction({ status: "idle" }, fd({ reference: "DH-7K4M2", accountName: "", accountNumber: "12", bankName: "" }));
    expect(out).toMatchObject({ status: "invalid", errors: { accountNumber: "invalid_account_number" } });
    expect(mod.requestRefund).not.toHaveBeenCalled();
    expect(getCurrentCustomer).not.toHaveBeenCalled();
  });
  it("rejects a malformed reference, sends a visitor to sign in, and reports a profile that is not ready", async () => {
    expect(await requestRefundAction({ status: "idle" }, fd({ reference: "x y", ...GOOD }))).toEqual({ status: "rejected", code: "ticket_not_found" });
    vi.mocked(getCurrentCustomer).mockResolvedValue({ supabase: {}, user: null, customer: null } as never);
    expect(await requestRefundAction({ status: "idle" }, fd({ reference: "DH-7K4M2", ...GOOD }))).toEqual({ status: "signin" });
    vi.mocked(getCurrentCustomer).mockResolvedValue({ supabase: {}, user: { id: "u1" }, customer: null } as never);
    expect(await requestRefundAction({ status: "idle" }, fd({ reference: "DH-7K4M2", ...GOOD }))).toEqual({ status: "rejected", code: "customer_not_found" });
  });
  it("finds nothing for a reference that is not this customer's, because row-level security hides it", async () => {
    const mod = await import("@/lib/payments/refund-db");
    vi.mocked(getCurrentCustomer).mockResolvedValue(customerCtx(null) as never);
    expect(await requestRefundAction({ status: "idle" }, fd({ reference: "DH-7K4M2", ...GOOD }))).toEqual({ status: "rejected", code: "ticket_not_found" });
    expect(mod.requestRefund).not.toHaveBeenCalled();
  });
  it("takes the customer and the ticket from the server and sends the tidied details", async () => {
    const mod = await import("@/lib/payments/refund-db");
    vi.mocked(mod.requestRefund).mockResolvedValue({ status: "requested", amountMinor: 250000 });
    expect(await requestRefundAction({ status: "idle" }, fd({ reference: "DH-7K4M2", customerId: "evil", ticketId: "evil", ...GOOD }))).toEqual({ status: "ok" });
    expect(mod.requestRefund).toHaveBeenCalledWith(admin, codec, {
      customerId: UUID1, ticketId: TICKET, ticketReference: "DH-7K4M2", details: { accountName: "Ada Obi", accountNumber: "0123456789", bankName: "Example Bank" },
    });
  });
  it("passes a known refusal back, and logs an unexpected failure by its kind, never with the account", async () => {
    const mod = await import("@/lib/payments/refund-db");
    vi.mocked(mod.requestRefund).mockRejectedValue(new RefundRejectedError("already_requested"));
    expect(await requestRefundAction({ status: "idle" }, fd({ reference: "DH-7K4M2", ...GOOD }))).toEqual({ status: "rejected", code: "already_requested" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(mod.requestRefund).mockRejectedValue(new Error("failed for 0123456789 at Example Bank"));
    expect(await requestRefundAction({ status: "idle" }, fd({ reference: "DH-7K4M2", ...GOOD }))).toEqual({ status: "rejected", code: "unexpected" });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/0123456789|Example Bank/);
    log.mockRestore();
  });
  it("withdraws only for the signed-in customer", async () => {
    const mod = await import("@/lib/payments/refund-db");
    vi.mocked(mod.withdrawRefund).mockResolvedValue();
    expect(await withdrawRefundAction({ status: "idle" }, fd({ reference: "DH-7K4M2" }))).toEqual({ status: "ok" });
    expect(mod.withdrawRefund).toHaveBeenCalledWith(admin, { customerId: UUID1, ticketReference: "DH-7K4M2" });
    vi.mocked(mod.withdrawRefund).mockRejectedValue(new RefundRejectedError("no_open_request"));
    expect(await withdrawRefundAction({ status: "idle" }, fd({ reference: "DH-7K4M2" }))).toEqual({ status: "rejected", code: "no_open_request" });
    vi.mocked(getCurrentCustomer).mockResolvedValue({ supabase: {}, user: null, customer: null } as never);
    expect(await withdrawRefundAction({ status: "idle" }, fd({ reference: "DH-7K4M2" }))).toEqual({ status: "signin" });
    expect(await withdrawRefundAction({ status: "idle" }, fd({ reference: "bad ref" }))).toEqual({ status: "rejected", code: "ticket_not_found" });
  });
});

describe("the staff top-up and refund actions", () => {
  const staffClient = { who: "staff client" };
  const adminRpc = vi.fn();
  const idle = { status: "idle" } as const;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireStaff).mockResolvedValue({ supabase: staffClient, staff: { id: "s1", role: "admin", name: "Ada", email: "a@s.test" } } as never);
    vi.mocked(createAdminClient).mockReturnValue({ rpc: adminRpc } as never);
  });

  it("confirms a top-up with the staff member's own client and shows what happened", async () => {
    vi.mocked(confirmTopup).mockResolvedValue({ status: "underpaid", receivedMinor: 1, expectedMinor: 2 });
    await expect(confirmTopupAction(idle, fd({ paymentId: UUID1, creditId: UUID2 }))).rejects.toThrow("REDIRECT /staff/payments?done=topup_part");
    expect(confirmTopup).toHaveBeenCalledWith(staffClient, UUID1, UUID2);
    vi.mocked(confirmTopup).mockResolvedValue({ status: "paid", receivedMinor: 2, expectedMinor: 2 });
    await expect(confirmTopupAction(idle, fd({ paymentId: UUID1, creditId: UUID2 }))).rejects.toThrow("done=paid");
    vi.mocked(confirmTopup).mockResolvedValue({ status: "overpaid", receivedMinor: 3, expectedMinor: 2 });
    await expect(confirmTopupAction(idle, fd({ paymentId: UUID1, creditId: UUID2 }))).rejects.toThrow("done=overpaid");
    vi.mocked(confirmTopup).mockRejectedValue(new StaffDbError("confirm_topup.refund_pending"));
    expect(await confirmTopupAction(idle, fd({ paymentId: UUID1, creditId: UUID2 }))).toEqual({ status: "error", message: staffErrorMessage("confirm_topup.refund_pending") });
    expect(await confirmTopupAction(idle, fd({ paymentId: "nope", creditId: UUID2 }))).toMatchObject({ status: "error" });
  });

  it("sends a caller who is not fully signed in away before anything is read", async () => {
    vi.mocked(requireStaff).mockRejectedValue(new Error("REDIRECT /staff/mfa"));
    await expect(revealRefundAccountAction(idle, fd({ refundId: UUID1 }))).rejects.toThrow("REDIRECT /staff/mfa");
    await expect(recordRefundPaidAction(idle, fd({ refundId: UUID1, bankReference: "TRF-1" }))).rejects.toThrow("REDIRECT /staff/mfa");
    expect(refundForPayout).not.toHaveBeenCalled();
    expect(adminRpc).not.toHaveBeenCalled();
    expect(recordRefundPaid).not.toHaveBeenCalled();
  });

  it("checks the admin first, then reads the details with a reason, and shows them for this one screen", async () => {
    const sealed = await codec.encrypt({ ticketId: TICKET, fieldKey: REFUND_DETAILS_FIELD, value: { accountName: "Ada Obi", accountNumber: "0123456789", bankName: "Example Bank" } });
    vi.mocked(refundForPayout).mockResolvedValue({ ticketId: TICKET, ticketReference: "DH-7K4M2", amountMinor: 250000, currency: "NGN", hasDetails: true });
    adminRpc.mockResolvedValue({ data: [{ out_ticket_id: TICKET, out_ciphertext: toPgBytea(sealed.ciphertext), out_key_id: sealed.keyId }], error: null });
    const out = await revealRefundAccountAction(idle, fd({ refundId: UUID1 }));
    expect(out).toEqual({ status: "ok", details: { accountName: "Ada Obi", accountNumber: "0123456789", bankName: "Example Bank" }, ticketReference: "DH-7K4M2", amountMinor: 250000, currency: "NGN" });
    expect(refundForPayout).toHaveBeenCalledWith(staffClient, UUID1);
    expect(adminRpc).toHaveBeenCalledWith("read_refund_details", { p_refund_id: UUID1, p_actor_staff_id: "s1", p_reason: "Paying a refund" });
    expect(vi.mocked(refundForPayout).mock.invocationCallOrder[0]).toBeLessThan(adminRpc.mock.invocationCallOrder[0]);
  });

  it("never reads the details when the admin check refuses, and says so plainly when they are gone or unreadable", async () => {
    vi.mocked(refundForPayout).mockRejectedValue(new StaffDbError("refunds.not_allowed"));
    expect(await revealRefundAccountAction(idle, fd({ refundId: UUID1 }))).toEqual({ status: "error", message: staffErrorMessage("refunds.not_allowed") });
    expect(adminRpc).not.toHaveBeenCalled();

    vi.mocked(refundForPayout).mockResolvedValue({ ticketId: TICKET, ticketReference: "DH-1", amountMinor: 1, currency: "NGN", hasDetails: false });
    expect(await revealRefundAccountAction(idle, fd({ refundId: UUID1 }))).toEqual({ status: "error", message: staffErrorMessage("refunds.details_unavailable") });
    expect(adminRpc).not.toHaveBeenCalled();

    vi.mocked(refundForPayout).mockResolvedValue({ ticketId: TICKET, ticketReference: "DH-1", amountMinor: 1, currency: "NGN", hasDetails: true });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    adminRpc.mockResolvedValue({ data: null, error: { message: "relation quotes Ada Obi", code: "XX000" } });
    expect(await revealRefundAccountAction(idle, fd({ refundId: UUID1 }))).toEqual({ status: "error", message: staffErrorMessage("refunds.details_unreadable") });
    adminRpc.mockResolvedValue({ data: [], error: null });
    expect(await revealRefundAccountAction(idle, fd({ refundId: UUID1 }))).toEqual({ status: "error", message: staffErrorMessage("refunds.details_unavailable") });
    const wrong = await codec.encrypt({ ticketId: OTHER_TICKET, fieldKey: REFUND_DETAILS_FIELD, value: { accountName: "A", accountNumber: "1", bankName: "B" } });
    adminRpc.mockResolvedValue({ data: [{ out_ticket_id: TICKET, out_ciphertext: toPgBytea(wrong.ciphertext), out_key_id: wrong.keyId }], error: null });
    expect(await revealRefundAccountAction(idle, fd({ refundId: UUID1 }))).toEqual({ status: "error", message: staffErrorMessage("refunds.details_unreadable") });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Ada Obi/);
    log.mockRestore();
    expect(await revealRefundAccountAction(idle, fd({ refundId: "nope" }))).toMatchObject({ status: "error" });
  });

  it("records a refund as paid with the admin's own client, trimming the bank reference, and returns a refusal as a message", async () => {
    vi.mocked(recordRefundPaid).mockResolvedValue();
    await expect(recordRefundPaidAction(idle, fd({ refundId: UUID1, bankReference: "  TRF-1  " }))).rejects.toThrow("REDIRECT /staff/payments?done=refunded");
    expect(recordRefundPaid).toHaveBeenCalledWith(staffClient, UUID1, "TRF-1");
    vi.mocked(recordRefundPaid).mockRejectedValue(new StaffDbError("refunds.not_allowed"));
    expect(await recordRefundPaidAction(idle, fd({ refundId: UUID1, bankReference: "TRF-1" }))).toEqual({ status: "error", message: staffErrorMessage("refunds.not_allowed") });
    vi.mocked(recordRefundPaid).mockClear();
    expect(await recordRefundPaidAction(idle, fd({ refundId: UUID1, bankReference: "ab" }))).toMatchObject({ status: "error" });
    expect(await recordRefundPaidAction(idle, fd({ refundId: "nope", bankReference: "TRF-1" }))).toMatchObject({ status: "error" });
    expect(recordRefundPaid).not.toHaveBeenCalled();
  });

  it("parses the refund forms strictly", () => {
    expect(parseRefundPaidForm({ refundId: UUID1, bankReference: " a  b c " })).toEqual({ ok: true, value: { refundId: UUID1, bankReference: "a b c" } });
    expect(parseRefundPaidForm({ refundId: UUID1, bankReference: "x".repeat(81) }).ok).toBe(false);
    expect(parseRefundPaidForm({ refundId: UUID1 }).ok).toBe(false);
    expect(parseRefundIdForm({ refundId: UUID2 })).toEqual({ ok: true, value: { refundId: UUID2 } });
    expect(parseRefundIdForm({ refundId: "x" }).ok).toBe(false);
  });
});
