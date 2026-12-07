import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, daysBetween, lagosToday, parseDateField, parseLagosDateTime, toLagosInput } from "@/lib/dates";
import { getMessages } from "@/lib/i18n";
import { minorToNairaInput, parseNairaToMinor } from "@/lib/money";
import { parseClaimForm, type ClaimFieldCode } from "@/lib/payments/claim";
import { CLAIM_REJECT_CODES, ClaimRejectedError, claimRejectionFromMessage } from "@/lib/payments/claim-db";

vi.mock("@/lib/auth/customer", () => ({ getCurrentCustomer: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({ admin: true })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/payments/claim-db", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/payments/claim-db")>()), claimPayment: vi.fn() }));

import { claimPaymentAction } from "@/app/account/requests/[reference]/actions";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { claimPayment as claimPaymentMock } from "@/lib/payments/claim-db";
import { revalidatePath } from "next/cache";

const NOW = new Date("2026-12-05T12:00:00Z");

describe("typed naira amounts", () => {
  it("reads what people type into whole kobo without floating point", () => {
    expect(parseNairaToMinor("5000")).toBe(500000);
    expect(parseNairaToMinor("5,000.50")).toBe(500050);
    expect(parseNairaToMinor("₦5,000.5")).toBe(500050);
    expect(parseNairaToMinor("NGN 5 000")).toBe(500000);
    expect(parseNairaToMinor("ngn5000.00")).toBe(500000);
    expect(parseNairaToMinor("0.07")).toBe(7);
    expect(parseNairaToMinor("19.99")).toBe(1999);
    expect(parseNairaToMinor("9999999999.99")).toBe(999999999999);
  });
  it("refuses anything that is not a clear positive amount", () => {
    for (const bad of ["", "  ", "abc", "-5", "0", "0.00", "5000.555", "1e5", ".50", "5,00,0.0.0", "12345678901", "5000 naira", "$5000"]) {
      expect(parseNairaToMinor(bad), bad).toBeNull();
    }
  });
  it("writes kobo back as plain text for a form field", () => {
    expect(minorToNairaInput(500000)).toBe("5000");
    expect(minorToNairaInput(550050)).toBe("5500.50");
    expect(minorToNairaInput(7)).toBe("0.07");
    expect(() => minorToNairaInput(-1)).toThrow();
    expect(() => minorToNairaInput(1.5)).toThrow();
    for (const minor of [1, 99, 100, 101, 123456, 999999999999]) expect(parseNairaToMinor(minorToNairaInput(minor))).toBe(minor);
  });
});

describe("Nigerian time in form fields", () => {
  it("reads a datetime-local value as WAT, UTC+1", () => {
    expect(parseLagosDateTime("2026-12-05T14:30")?.toISOString()).toBe("2026-12-05T13:30:00.000Z");
    expect(parseLagosDateTime("2026-12-05T14:30:15")?.toISOString()).toBe("2026-12-05T13:30:15.000Z");
    expect(parseLagosDateTime("2026-12-05T00:00")?.toISOString()).toBe("2026-12-04T23:00:00.000Z");
  });
  it("refuses impossible dates instead of rolling them into the next month", () => {
    for (const bad of ["2026-02-31T10:00", "2026-13-01T10:00", "2026-12-05T25:00", "2026-12-05T10:61", "2026-12-05", "tomorrow", ""]) {
      expect(parseLagosDateTime(bad), bad).toBeNull();
    }
    expect(parseLagosDateTime("2028-02-29T10:00")).not.toBeNull();
    expect(parseLagosDateTime("2027-02-29T10:00")).toBeNull();
  });
  it("shows a stored time back in the field, and the date in Lagos rather than UTC", () => {
    expect(toLagosInput("2026-12-05T13:30:00Z")).toBe("2026-12-05T14:30");
    expect(toLagosInput("not a date")).toBe("");
    expect(parseLagosDateTime(toLagosInput("2026-12-05T13:30:00Z"))?.toISOString()).toBe("2026-12-05T13:30:00.000Z");
    expect(lagosToday(new Date("2026-12-05T23:30:00Z"))).toBe("2026-12-06");
    expect(lagosToday(new Date("2026-12-05T22:30:00Z"))).toBe("2026-12-05");
  });
  it("handles date fields and date arithmetic", () => {
    expect(parseDateField("2026-12-05")).toBe("2026-12-05");
    expect(parseDateField("2026-02-30")).toBeNull();
    expect(parseDateField("05/12/2026")).toBeNull();
    expect(daysBetween("2026-12-01", "2026-12-05")).toBe(4);
    expect(daysBetween("2026-12-05", "2026-12-01")).toBe(-4);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("the customer's claim form", () => {
  const good = { senderName: "  Ada   Obi ", amount: "5,000", transferredAt: "2026-12-05T11:00" };
  it("accepts a clear claim, tidying the name", () => {
    const r = parseClaimForm(good, NOW);
    expect(r).toMatchObject({ ok: true, value: { senderName: "Ada Obi", amountMinor: 500000 } });
    if (r.ok) expect(r.value.transferredAt.toISOString()).toBe("2026-12-05T10:00:00.000Z");
  });
  it("names the field and the problem for every kind of mistake", () => {
    const cases: [Record<string, unknown>, Record<string, ClaimFieldCode>][] = [
      [{ ...good, senderName: "" }, { senderName: "required" }],
      [{ ...good, senderName: " A " }, { senderName: "too_short" }],
      [{ ...good, senderName: "x".repeat(121) }, { senderName: "too_long" }],
      [{ ...good, amount: "" }, { amount: "required" }],
      [{ ...good, amount: "lots" }, { amount: "invalid_amount" }],
      [{ ...good, amount: "0" }, { amount: "invalid_amount" }],
      [{ ...good, transferredAt: "" }, { transferredAt: "required" }],
      [{ ...good, transferredAt: "2026-02-31T10:00" }, { transferredAt: "invalid_time" }],
      [{ ...good, transferredAt: "2026-12-05T14:00" }, { transferredAt: "future_time" }],
      [{ ...good, transferredAt: "2026-10-01T10:00" }, { transferredAt: "old_time" }],
      [{ senderName: 5, amount: null, transferredAt: undefined }, { senderName: "required", amount: "required", transferredAt: "required" }],
    ];
    for (const [input, errors] of cases) expect(parseClaimForm(input, NOW)).toEqual({ ok: false, errors });
  });
  it("allows a few minutes of clock difference but not an hour", () => {
    expect(parseClaimForm({ ...good, transferredAt: "2026-12-05T13:05" }, NOW).ok).toBe(true); // 12:05Z
    expect(parseClaimForm({ ...good, transferredAt: "2026-12-05T13:30" }, NOW).ok).toBe(false); // 12:30Z
  });
  it("has screen text for every field error and every rejection the database can give", () => {
    const m = getMessages().services.request.claim;
    const codes: ClaimFieldCode[] = ["required", "too_short", "too_long", "invalid_amount", "invalid_time", "future_time", "old_time"];
    for (const c of codes) expect(m.fieldErrors[c]).toMatch(/\S/);
    for (const c of CLAIM_REJECT_CODES) expect(m.rejections[c]).toMatch(/\S/);
    expect(m.rejections.unexpected).toMatch(/\S/);
  });
});

function fakeRpc(result: { data?: unknown; error?: { message: string; code?: string } | null }) {
  const calls: { fn: string; args: unknown }[] = [];
  const client = { rpc: async (fn: string, args: unknown) => { calls.push({ fn, args }); return { data: result.data ?? null, error: result.error ?? null }; } } as unknown as SupabaseClient;
  return { client, calls };
}
const claim = { senderName: "Ada Obi", amountMinor: 500000, transferredAt: new Date("2026-12-05T10:00:00Z") };

describe("the claim_payment adapter", () => {
  afterEach(() => vi.restoreAllMocks());
  const real = () => vi.importActual<typeof import("@/lib/payments/claim-db")>("@/lib/payments/claim-db");
  it("passes exactly what the function expects and maps its result", async () => {
    const { client, calls } = fakeRpc({ data: [{ out_status: "awaiting_confirmation", out_payment_reference: "PAY-ABCD2345", out_ticket_reference: "DH-7K4M2" }] });
    const r = await (await real()).claimPayment(client, { customerId: "c1", paymentReference: "PAY-ABCD2345", claim });
    expect(r).toEqual({ status: "awaiting_confirmation", paymentReference: "PAY-ABCD2345", ticketReference: "DH-7K4M2" });
    expect(calls[0]).toEqual({ fn: "claim_payment", args: { p_customer_id: "c1", p_payment_reference: "PAY-ABCD2345", p_sender_name: "Ada Obi", p_amount_minor: 500000, p_transferred_at: "2026-12-05T10:00:00.000Z" } });
  });
  it("turns each known database code into a rejection", async () => {
    for (const code of CLAIM_REJECT_CODES) {
      const { client } = fakeRpc({ error: { message: `claim_payment: ${code}` } });
      const err = await (await real()).claimPayment(client, { customerId: "c1", paymentReference: "p", claim }).catch((e) => e);
      expect(err).toBeInstanceOf(ClaimRejectedError);
      expect((err as ClaimRejectedError).code).toBe(code);
    }
    expect(claimRejectionFromMessage("claim_payment: made_up")).toBeNull();
    expect(claimRejectionFromMessage("something else")).toBeNull();
  });
  it("hides unexpected failures, and logs the error code but never the message, which can quote the customer's name", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = fakeRpc({ error: { message: 'new row for relation "payments" violates check constraint, Failing row contains (Ada Obi)', code: "23514" } });
    await expect((await real()).claimPayment(client, { customerId: "c1", paymentReference: "p", claim })).rejects.toThrow("The payment details could not be saved.");
    expect(log).toHaveBeenCalledWith("claim_payment failed", { code: "23514" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("Ada");
  });
});

describe("the I-have-paid server action", () => {
  beforeEach(() => vi.clearAllMocks());
  // null means row-level security returned no ticket at all
  const ticketWith = (payments: unknown) => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: payments === null ? null : { payments } }) }) }) }),
  });
  const signedIn = (payments: unknown = [{ reference: "PAY-ABCD2345" }]) =>
    vi.mocked(getCurrentCustomer).mockResolvedValue({ supabase: ticketWith(payments), user: { id: "u1" }, customer: { id: "cust-from-session", is_test: false } } as never);
  const form = (over: Record<string, string> = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ reference: "DH-7K4M2", senderName: "Ada Obi", amount: "5000", transferredAt: "2026-12-05T11:00", ...over })) f.set(k, v);
    return f;
  };
  const run = (f: FormData) => claimPaymentAction({ status: "idle" }, f);
  const realNow = Date.now();
  const recent = () => toLagosInput(new Date(realNow - 3_600_000).toISOString());

  it("checks the form before touching the account", async () => {
    expect(await run(form({ amount: "lots" }))).toEqual({ status: "invalid", errors: { amount: "invalid_amount" } });
    expect(await run(form({ reference: "bad ref!" }))).toEqual({ status: "rejected", code: "payment_not_found" });
    expect(getCurrentCustomer).not.toHaveBeenCalled();
    expect(claimPaymentMock).not.toHaveBeenCalled();
  });
  it("asks the customer to sign in again, and handles a profile that is not ready", async () => {
    vi.mocked(getCurrentCustomer).mockResolvedValue({ supabase: {}, user: null, customer: null } as never);
    expect(await run(form({ transferredAt: recent() }))).toEqual({ status: "signin" });
    vi.mocked(getCurrentCustomer).mockResolvedValue({ supabase: {}, user: { id: "u" }, customer: null } as never);
    expect(await run(form({ transferredAt: recent() }))).toEqual({ status: "rejected", code: "customer_not_found" });
    expect(claimPaymentMock).not.toHaveBeenCalled();
  });
  it("uses the customer id from the verified session, never one from the browser", async () => {
    signedIn();
    vi.mocked(claimPaymentMock).mockResolvedValue({ status: "awaiting_confirmation", paymentReference: "PAY-ABCD2345", ticketReference: "DH-7K4M2" });
    const f = form({ transferredAt: recent() });
    f.set("customerId", "someone-else");
    f.set("paymentReference", "PAY-OTHER");
    expect(await run(f)).toEqual({ status: "ok" });
    expect(claimPaymentMock).toHaveBeenCalledTimes(1);
    const args = vi.mocked(claimPaymentMock).mock.calls[0][1];
    expect(args).toMatchObject({ customerId: "cust-from-session", paymentReference: "PAY-ABCD2345" });
    expect(args.claim).toMatchObject({ senderName: "Ada Obi", amountMinor: 500000 });
    expect(revalidatePath).toHaveBeenCalledWith("/account/requests/DH-7K4M2");
  });
  it("finds nothing when the ticket is not the customer's own", async () => {
    signedIn(null);
    expect(await run(form({ transferredAt: recent() }))).toEqual({ status: "rejected", code: "payment_not_found" });
    signedIn([]);
    expect(await run(form({ transferredAt: recent() }))).toEqual({ status: "rejected", code: "payment_not_found" });
    expect(claimPaymentMock).not.toHaveBeenCalled();
  });
  it("reports a database rejection by code and hides anything unexpected", async () => {
    signedIn();
    vi.mocked(claimPaymentMock).mockRejectedValueOnce(new ClaimRejectedError("not_claimable"));
    expect(await run(form({ transferredAt: recent() }))).toEqual({ status: "rejected", code: "not_claimable" });
    vi.mocked(claimPaymentMock).mockRejectedValueOnce(new Error("connection lost"));
    expect(await run(form({ transferredAt: recent() }))).toEqual({ status: "rejected", code: "unexpected" });
  });
});
