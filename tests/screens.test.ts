import { beforeEach, describe, expect, it, vi } from "vitest";
import cv from "../config/services/cv.v1.json";
import { formatLagos } from "@/lib/dates";
import { answerErrorMessage, rejectionMessage } from "@/lib/forms/messages";
import { getMessages } from "@/lib/i18n";
import { REJECT_CODES } from "@/lib/requests/submit";
import type { AnswerErrorCode } from "@/lib/services/answers";
import { parsePricingRules, type PriceTable } from "@/lib/services/pricing";
import { buildPriceList } from "@/lib/services/price-list";
import { blockFromRow, type TranslationSet } from "@/lib/services/translations";

vi.mock("@/lib/auth/customer", () => ({ getCurrentCustomer: vi.fn() }));
vi.mock("@/lib/services/catalogue", () => ({ loadService: vi.fn() }));
vi.mock("@/lib/requests", () => ({ submitRequestForCustomer: vi.fn() }));

import { getCurrentCustomer } from "@/lib/auth/customer";
import { submitRequestForCustomer } from "@/lib/requests";
import { loadService } from "@/lib/services/catalogue";
import { submitRequestAction } from "@/app/services/[slug]/request/actions";

describe("screen text", () => {
  const every: Record<AnswerErrorCode, true> = {
    required: true, wrong_type: true, too_short: true, too_long: true, invalid_characters: true, invalid_email: true, invalid_phone: true,
    invalid_date: true, out_of_range: true, not_integer: true, invalid_option: true, too_many_selected: true, under_age: true,
  };
  it("has its own plain message for every answer error code", () => {
    const generic = getMessages().services.form.checkAnswers;
    for (const code of Object.keys(every) as AnswerErrorCode[]) {
      expect(answerErrorMessage(code)).toMatch(/\S/);
      expect(answerErrorMessage(code)).not.toBe(generic);
    }
    expect(answerErrorMessage("nope" as AnswerErrorCode)).toBe(generic);
  });
  it("explains the rejections a customer can act on, and hides the rest behind one safe line", () => {
    for (const code of ["customer_email_not_verified", "service_not_available", "payment_method_inactive", "acknowledgement_required"]) {
      expect(rejectionMessage(code)).not.toBe(getMessages().services.form.saveFailed);
    }
    for (const code of REJECT_CODES) expect(rejectionMessage(code)).toMatch(/\S/);
    expect(rejectionMessage("price_line_mismatch")).toBe(getMessages().services.form.saveFailed);
    expect(rejectionMessage("something_new")).toBe(getMessages().services.form.saveFailed);
  });
});

describe("price list and dates", () => {
  const translations: TranslationSet = { en: blockFromRow({ labels: cv.translations.en.labels, instructions: {}, messages: {}, consent_text: null, scope_statement: null }) };
  const prices: PriceTable = Object.fromEntries(cv.prices.map((p) => [p.priceKey, { offerMinor: p.listPriceMinor, listMinor: p.listPriceMinor }]));
  it("lists the base price first, then extras and per-unit prices, with English labels", () => {
    const list = buildPriceList(parsePricingRules(cv.pricingRules), prices, translations, "en");
    expect(list.map((i) => [i.label, i.kind, i.amountMinor])).toEqual([
      ["CV writing", "base", 500000], ["Academic CV format", "extra", 200000], ["Cover letter", "extra", 300000], ["Extra revisions", "each", 150000]]);
  });
  it("leaves out a line whose price is not set rather than showing a wrong one", () => {
    const rest = Object.fromEntries(Object.entries(prices).filter(([key]) => key !== "cover_letter")) as PriceTable;
    expect(buildPriceList(parsePricingRules(cv.pricingRules), rest, translations, "en").map((i) => i.key)).not.toContain("cover_letter");
  });
  it("shows times in Nigerian time", () => {
    expect(formatLagos("2026-12-03T10:00:00Z")).toMatch(/11:00/);
    expect(formatLagos("2026-12-03T10:00:00Z")).toMatch(/2026/);
    expect(formatLagos("not a date")).toBe("not a date");
  });
});

describe("the submit action decides everything that matters on the server", () => {
  const CUSTOMER = { id: "c1", is_test: false };
  const VERSION = "44444444-4444-4444-8444-444444444444";
  const good = { slug: "cv-writing", versionId: VERSION, submissionToken: "token-0001-abcd", answers: { full_name: "Ada" }, acknowledged: { scopeStatement: true, deletionTerms: true } };
  const signedIn = (customer: unknown = CUSTOMER) => vi.mocked(getCurrentCustomer).mockResolvedValue({ user: { id: "u1" }, customer } as never);
  const service = (id = VERSION) => vi.mocked(loadService).mockResolvedValue({ version: { id } } as never);

  beforeEach(() => vi.resetAllMocks());

  it("rejects malformed input before touching anything", async () => {
    for (const bad of [null, {}, { ...good, versionId: "nope" }, { ...good, submissionToken: "short" }, { ...good, acknowledged: { scopeStatement: true } }, { ...good, answers: { a: "x".repeat(200_000) } }]) {
      expect(await submitRequestAction(bad)).toEqual({ status: "rejected", code: "invalid_answers" });
    }
    expect(getCurrentCustomer).not.toHaveBeenCalled();
  });
  it("sends a visitor to sign in, and reports a profile that is not ready", async () => {
    vi.mocked(getCurrentCustomer).mockResolvedValue({ user: null, customer: null } as never);
    expect(await submitRequestAction(good)).toEqual({ status: "signin" });
    vi.mocked(getCurrentCustomer).mockResolvedValue({ user: { id: "u1" }, customer: null } as never);
    expect(await submitRequestAction(good)).toEqual({ status: "rejected", code: "customer_not_found" });
    expect(submitRequestForCustomer).not.toHaveBeenCalled();
  });
  it("refuses a version the customer is not allowed to see for that service", async () => {
    signedIn();
    service("99999999-9999-4999-8999-999999999999");
    expect(await submitRequestAction(good)).toEqual({ status: "rejected", code: "service_not_available" });
    vi.mocked(loadService).mockResolvedValue(null);
    expect(await submitRequestAction(good)).toEqual({ status: "rejected", code: "service_not_available" });
    expect(submitRequestForCustomer).not.toHaveBeenCalled();
  });
  it("takes the test flag and the customer from the server, never from the browser", async () => {
    signedIn({ id: "c-test", is_test: true });
    service();
    vi.mocked(submitRequestForCustomer).mockResolvedValue({ ok: true, request: { reference: "DH-7K4M2" }, quote: null } as never);
    const result = await submitRequestAction({ ...good, isTest: false, customerId: "someone-else" });
    expect(result).toEqual({ status: "ok", reference: "DH-7K4M2" });
    expect(loadService).toHaveBeenCalledWith("cv-writing", { preview: true });
    expect(submitRequestForCustomer).toHaveBeenCalledWith(expect.objectContaining({ customerId: "c-test", isTest: true, versionId: VERSION, language: "en" }));
    signedIn({ id: "c-real", is_test: false });
    await submitRequestAction({ ...good, isTest: true });
    expect(loadService).toHaveBeenLastCalledWith("cv-writing", { preview: false });
    expect(submitRequestForCustomer).toHaveBeenLastCalledWith(expect.objectContaining({ customerId: "c-real", isTest: false }));
  });
  it("passes field errors and rejections back to the form", async () => {
    signedIn();
    service();
    vi.mocked(submitRequestForCustomer).mockResolvedValueOnce({ ok: false, kind: "invalid", errors: [{ field: "full_name", code: "required" }] } as never);
    expect(await submitRequestAction(good)).toEqual({ status: "invalid", errors: [{ field: "full_name", code: "required" }] });
    vi.mocked(submitRequestForCustomer).mockResolvedValueOnce({ ok: false, kind: "rejected", code: "payment_method_inactive" } as never);
    expect(await submitRequestAction(good)).toEqual({ status: "rejected", code: "payment_method_inactive" });
  });
});
