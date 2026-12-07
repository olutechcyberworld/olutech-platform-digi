import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import cv from "../config/services/cv.v1.json";
import { bytesToBase64, hexToBytes } from "@/lib/crypto/bytes";
import { createSensitiveCodec, parseKeyRing, SensitiveDataError, type SensitiveCodec } from "@/lib/crypto/sensitive";
import { PricingError, type PriceTable } from "@/lib/services/pricing";
import { blockFromRow, type TranslationSet } from "@/lib/services/translations";
import { acknowledgementVersion, prepareServiceRequest, type PrepareInput, type RequestVersion } from "@/lib/requests/prepare";
import { createSupabaseRequestDb, rejectionFromMessage } from "@/lib/requests/supabase-db";
import { RequestRejectedError, submitServiceRequest, type CreatedRequest, type RequestDb, type SubmitInput } from "@/lib/requests/submit";

const KEY = `k1:${bytesToBase64(new Uint8Array(32).fill(5))}`;
const realCodec = createSensitiveCodec(parseKeyRing({ SENSITIVE_DATA_KEY: KEY }));
const TICKET = "11111111-1111-4111-8111-111111111111";
const OTHER_TICKET = "22222222-2222-4222-8222-222222222222";
const CUSTOMER = "33333333-3333-4333-8333-333333333333";
const NOW = new Date("2026-11-30T10:00:00Z");

const translations: TranslationSet = {
  en: blockFromRow({
    labels: cv.translations.en.labels,
    instructions: cv.translations.en.instructions,
    messages: cv.translations.en.messages,
    consent_text: cv.translations.en.consentText,
    scope_statement: cv.translations.en.scopeStatement,
  }),
};
const version: RequestVersion = {
  id: "44444444-4444-4444-8444-444444444444",
  versionNumber: 1,
  serviceId: "55555555-5555-4555-8555-555555555555",
  serviceSlug: "cv-writing",
  formSchema: cv.formSchema,
  pricingRules: cv.pricingRules,
  translations,
};
const prices: PriceTable = Object.fromEntries(cv.prices.map((p) => [p.priceKey, { offerMinor: p.listPriceMinor, listMinor: p.listPriceMinor }]));

const publicSector = {
  cv_format: "public_sector", full_name: "Adaeze Okafor", phone: "0803 123 4567", target_role: "Administrative Officer",
  work_history: "Ministry clerk, 2020 to 2026.", education: "B.Sc. Accounting, 2019", skills: "Records, Excel",
  referees_choice: "provide", referees: "Dr A, Director, 0803 000 0000",
  personal_fields: ["date_of_birth", "state_of_origin"], date_of_birth: "1996-06-14", state_of_origin: "Oyo",
  add_cover_letter: true, extra_revisions: 1,
};
const ticked = { scopeStatement: true, deletionTerms: true };
const base = (over: Partial<PrepareInput> = {}): PrepareInput => ({
  ticketId: TICKET, customerId: CUSTOMER, language: "en", isTest: true, submissionToken: "token-0001-abcd", version,
  rawAnswers: publicSector, acknowledged: ticked, prices, codec: realCodec, now: NOW, ...over,
});

describe("preparing a request", () => {
  it("builds the database arguments: plain answers as data, sensitive answers as ciphertext, frozen price lines", async () => {
    const r = await prepareServiceRequest(base());
    if (!r.ok) throw new Error(JSON.stringify(r.errors));
    const a = r.args;
    expect(a).toMatchObject({ p_ticket_id: TICKET, p_customer_id: CUSTOMER, p_service_version_id: version.id, p_language: "en", p_is_test: true, p_currency: "NGN", p_summary: "CV writing" });
    expect(Object.keys(a.p_plain_answers).sort()).toEqual(["add_cover_letter", "cv_format", "education", "extra_revisions", "full_name", "personal_fields", "phone", "referees_choice", "skills", "target_role", "work_history"].sort());
    expect(a.p_plain_answers.phone).toBe("+2348031234567");
    expect(Object.keys(a.p_sensitive_answers).sort()).toEqual(["date_of_birth", "referees", "state_of_origin"]);
    expect(JSON.stringify(a.p_plain_answers)).not.toContain("1996-06-14");
    expect(JSON.stringify(a)).not.toContain("Dr A, Director");
    expect(a.p_price_lines.map((l) => [l.line_type, l.price_key, l.quantity, l.amount_minor, l.description])).toEqual([
      ["base", "base", 1, 500000, "CV writing"], ["add_on", "cover_letter", 1, 300000, "Cover letter"], ["per_unit", "extra_revision", 1, 150000, "Extra revisions"]]);
    expect(r.quote.totalMinor).toBe(950000);
  });

  it("encrypts each sensitive answer so only the same ticket and field can open it", async () => {
    const r = await prepareServiceRequest(base());
    if (!r.ok) throw new Error("expected ok");
    for (const [field, sealed] of Object.entries(r.args.p_sensitive_answers)) {
      expect(sealed.hex).toMatch(/^[0-9a-f]+$/);
      expect(sealed.hex.length).toBeGreaterThanOrEqual(58);
      expect(sealed.key_id).toBe("k1");
      const ciphertext = hexToBytes(sealed.hex);
      const opened = await realCodec.decrypt({ ticketId: TICKET, fieldKey: field, ciphertext, keyId: "k1" });
      expect(opened).toBe(field === "date_of_birth" ? "1996-06-14" : field === "state_of_origin" ? "Oyo" : "Dr A, Director, 0803 000 0000");
      await expect(realCodec.decrypt({ ticketId: OTHER_TICKET, fieldKey: field, ciphertext, keyId: "k1" })).rejects.toBeInstanceOf(SensitiveDataError);
    }
  });

  it("records the exact wording acknowledged, and the language it was actually shown in", async () => {
    const r = await prepareServiceRequest(base({ language: "yo" }));
    if (!r.ok) throw new Error("expected ok");
    expect(r.args.p_language).toBe("yo");
    expect(r.args.p_acknowledgements).toEqual([
      { kind: "deletion_terms", text_version: "cv-writing/v1/en/deletion_terms", language: "en" },
      { kind: "scope_statement", text_version: "cv-writing/v1/en/scope_statement", language: "en" }]);
    expect(acknowledgementVersion("x", 3, "ha", "scope_statement")).toBe("x/v3/ha/scope_statement");
  });

  it("returns field errors without encrypting anything when the answers are wrong", async () => {
    const encrypt = vi.fn();
    const spy: SensitiveCodec = { encrypt, decrypt: realCodec.decrypt };
    const r = await prepareServiceRequest(base({ codec: spy, rawAnswers: { ...publicSector, date_of_birth: "2099-01-01", full_name: "" } }));
    expect(r).toEqual({ ok: false, errors: expect.arrayContaining([{ field: "full_name", code: "required" }, { field: "date_of_birth", code: "out_of_range" }]) });
    expect(encrypt).not.toHaveBeenCalled();
  });

  it("requires both acknowledgements as the customer's own action", async () => {
    const encrypt = vi.fn();
    const spy: SensitiveCodec = { encrypt, decrypt: realCodec.decrypt };
    const r = await prepareServiceRequest(base({ codec: spy, acknowledged: { scopeStatement: true, deletionTerms: false } }));
    expect(r).toEqual({ ok: false, errors: [{ field: "ack_deletion_terms", code: "required" }] });
    const both = await prepareServiceRequest(base({ codec: spy, acknowledged: { scopeStatement: false, deletionTerms: false } }));
    expect(both.ok === false && both.errors.map((e) => e.field)).toEqual(["ack_scope_statement", "ack_deletion_terms"]);
    expect(encrypt).not.toHaveBeenCalled();
  });

  it("treats a broken service definition as our fault and throws", async () => {
    await expect(prepareServiceRequest(base({ prices: { ...prices, base: undefined as never } }))).rejects.toBeInstanceOf(PricingError);
    const brokenRules = { ...(cv.pricingRules as object), lines: [{ key: "base", type: "base", priceKey: "base" }, { key: "x", type: "add_on", priceKey: "x", when: { field: "ghost", equals: true } }] };
    await expect(prepareServiceRequest(base({ version: { ...version, pricingRules: brokenRules } }))).rejects.toThrow(/inconsistent pricing/);
    const noNotice: TranslationSet = { en: { ...translations.en!, messages: {} } };
    await expect(prepareServiceRequest(base({ version: { ...version, translations: noNotice } }))).rejects.toThrow(/deletion notice/);
    const noScope: TranslationSet = { en: { ...translations.en!, scopeStatement: null } };
    await expect(prepareServiceRequest(base({ version: { ...version, translations: noScope } }))).rejects.toThrow(/scope statement/);
  });
});

function fakeDb(over: Partial<RequestDb> = {}) {
  const created: CreatedRequest = { ticketId: TICKET, reference: "DH-7K4M2", paymentId: "p1", paymentReference: "PAY-ABCD2345", amountMinor: 950000, currency: "NGN", expiresAt: "2026-12-03T10:00:00Z", created: true };
  const db: RequestDb & { createRequest: ReturnType<typeof vi.fn> } = {
    loadVersion: vi.fn(async () => version),
    loadPrices: vi.fn(async () => prices),
    createRequest: vi.fn(async () => created),
    ...over,
  } as never;
  return { db, created };
}
const submitInput: SubmitInput = { customerId: CUSTOMER, versionId: version.id, language: "en", isTest: true, submissionToken: "token-0001-abcd", rawAnswers: publicSector, acknowledged: ticked };

describe("submitting a request", () => {
  it("creates the request once and returns the quote it was priced at", async () => {
    const { db, created } = fakeDb();
    const r = await submitServiceRequest({ db, codec: realCodec, newId: () => TICKET, now: NOW }, submitInput);
    expect(r).toMatchObject({ ok: true, request: created, quote: { totalMinor: 950000 } });
    expect(db.createRequest).toHaveBeenCalledTimes(1);
    expect(db.createRequest.mock.calls[0][0]).toMatchObject({ p_ticket_id: TICKET, p_submission_token: "token-0001-abcd" });
  });

  it("returns the first ticket on a repeat and does not offer a possibly different quote", async () => {
    const { db, created } = fakeDb({ createRequest: vi.fn(async () => ({ ...created, created: false })) });
    const r = await submitServiceRequest({ db, codec: realCodec, now: NOW }, submitInput);
    expect(r).toMatchObject({ ok: true, quote: null, request: { created: false, reference: "DH-7K4M2" } });
  });

  it("stops on a missing version and on invalid answers before writing anything", async () => {
    const none = fakeDb({ loadVersion: vi.fn(async () => null) });
    expect(await submitServiceRequest({ db: none.db, codec: realCodec }, submitInput)).toEqual({ ok: false, kind: "rejected", code: "version_not_found" });
    expect(none.db.createRequest).not.toHaveBeenCalled();
    const bad = fakeDb();
    const r = await submitServiceRequest({ db: bad.db, codec: realCodec, now: NOW }, { ...submitInput, rawAnswers: { cv_format: "nonsense" } });
    expect(r).toMatchObject({ ok: false, kind: "invalid" });
    expect(bad.db.createRequest).not.toHaveBeenCalled();
  });

  it("reports a database rejection as a code and lets unexpected failures through", async () => {
    const rejected = fakeDb({ createRequest: vi.fn(async () => { throw new RequestRejectedError("payment_method_inactive"); }) });
    expect(await submitServiceRequest({ db: rejected.db, codec: realCodec, now: NOW }, submitInput)).toEqual({ ok: false, kind: "rejected", code: "payment_method_inactive" });
    const broken = fakeDb({ createRequest: vi.fn(async () => { throw new Error("connection lost"); }) });
    await expect(submitServiceRequest({ db: broken.db, codec: realCodec, now: NOW }, submitInput)).rejects.toThrow("connection lost");
  });
});

type Call = { table?: string; select?: string; eq?: [string, string]; rpc?: [string, unknown] };
function fakeClient(opts: { version?: unknown; versionError?: boolean; prices?: unknown[]; rpc?: { data?: unknown; error?: { message: string } | null } }) {
  const calls: Call[] = [];
  const chain = (table: string, result: () => unknown) => {
    const c: Record<string, unknown> = {};
    c.select = (cols: string) => { calls.push({ table, select: cols }); return c; };
    c.eq = (col: string, val: string) => { calls.push({ table, eq: [col, val] }); return c; };
    c.maybeSingle = async () => result();
    c.then = (resolve: (v: unknown) => unknown) => resolve(result());
    return c;
  };
  const client = {
    from: (table: string) =>
      table === "service_versions"
        ? chain(table, () => (opts.versionError ? { data: null, error: { message: "boom" } } : { data: opts.version ?? null, error: null }))
        : chain(table, () => ({ data: opts.prices ?? [], error: null })),
    rpc: async (fn: string, args: unknown) => { calls.push({ rpc: [fn, args] }); return opts.rpc ?? { data: [], error: null }; },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe("the Supabase adapter", () => {
  const row = {
    id: version.id, version_number: 1, service_id: version.serviceId, form_schema: cv.formSchema, pricing_rules: cv.pricingRules,
    services: { slug: "cv-writing" },
    service_translations: [{ language: "en", labels: cv.translations.en.labels, instructions: cv.translations.en.instructions, messages: cv.translations.en.messages, consent_text: null, scope_statement: cv.translations.en.scopeStatement }],
  };
  it("loads a version with its translations and asks for it by id", async () => {
    const { client, calls } = fakeClient({ version: row });
    const v = await createSupabaseRequestDb(client).loadVersion(version.id);
    expect(v).toMatchObject({ id: version.id, versionNumber: 1, serviceSlug: "cv-writing", serviceId: version.serviceId });
    expect(v?.translations.en?.labels["service.name"]).toBe("CV writing");
    expect(v?.translations.en?.scopeStatement).toMatch(/two working days/);
    expect(calls.find((c) => c.eq)?.eq).toEqual(["id", version.id]);
    // The two tables are linked twice, so the embed must name the constraint (see tests/sql/75_embed_contract.sql).
    expect(calls.find((c) => c.select)?.select).toContain("services!service_versions_service_id_fkey!inner(slug)");
    expect(await createSupabaseRequestDb(fakeClient({}).client).loadVersion(version.id)).toBeNull();
    await expect(createSupabaseRequestDb(fakeClient({ versionError: true }).client).loadVersion(version.id)).rejects.toThrow("Could not load the service version.");
  });
  it("reads prices from the server-only view, never the public one", async () => {
    const { client, calls } = fakeClient({ prices: [{ price_key: "base", list_price_minor: 500000, offer_price_minor: 400000 }] });
    expect(await createSupabaseRequestDb(client).loadPrices(version.serviceId)).toEqual({ base: { offerMinor: 400000, listMinor: 500000 } });
    expect(calls[0].table).toBe("current_prices_all");
    const huge = fakeClient({ prices: [{ price_key: "base", list_price_minor: 2 ** 60, offer_price_minor: 1 }] });
    await expect(createSupabaseRequestDb(huge.client).loadPrices(version.serviceId)).rejects.toThrow(/too large/);
  });
  it("calls the one database function and maps its result", async () => {
    const out = { out_ticket_id: TICKET, out_reference: "DH-7K4M2", out_payment_id: "p1", out_payment_reference: "PAY-ABCD2345", out_amount_minor: 950000, out_currency: "NGN", out_expires_at: "2026-12-03T10:00:00Z", out_created: true };
    const { client, calls } = fakeClient({ rpc: { data: [out] } });
    const prepared = await prepareServiceRequest(base());
    if (!prepared.ok) throw new Error("expected a valid request");
    const r = await createSupabaseRequestDb(client).createRequest(prepared.args);
    expect(r).toEqual({ ticketId: TICKET, reference: "DH-7K4M2", paymentId: "p1", paymentReference: "PAY-ABCD2345", amountMinor: 950000, currency: "NGN", expiresAt: "2026-12-03T10:00:00Z", created: true });
    expect(calls[0].rpc?.[0]).toBe("create_service_request");
  });
  it("turns known database codes into rejections and hides everything else", async () => {
    const known = fakeClient({ rpc: { error: { message: "create_service_request: service_not_available" } } });
    await expect(createSupabaseRequestDb(known.client).createRequest({} as never)).rejects.toBeInstanceOf(RequestRejectedError);
    const secret = fakeClient({ rpc: { error: { message: 'duplicate key value violates unique constraint "tickets_pkey" Key (id)=(secret-id)' } } });
    await expect(createSupabaseRequestDb(secret.client).createRequest({} as never)).rejects.toThrow("The request could not be saved.");
    expect(rejectionFromMessage("create_service_request: made_up_code")).toBeNull();
    expect(rejectionFromMessage("something else")).toBeNull();
    expect(rejectionFromMessage("create_service_request: nothing_to_pay")?.code).toBe("nothing_to_pay");
  });
});
