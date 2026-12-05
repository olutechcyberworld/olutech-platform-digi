import { describe, expect, it } from "vitest";
import cv from "../config/services/cv.v1.json";
import { clearDraft, DRAFT_TTL_MS, draftKey, loadDraft, saveDraft } from "@/lib/forms/draft";
import { applyDefaults, buildFormView } from "@/lib/forms/view";
import { formatMinor } from "@/lib/money";
import { bankDetailsFromConfig } from "@/lib/payments/bank-details";
import { parseFormSchema } from "@/lib/services/form-schema";
import { blockFromRow, type TranslationSet } from "@/lib/services/translations";

const form = parseFormSchema(cv.formSchema);
const translations: TranslationSet = {
  en: blockFromRow({ labels: cv.translations.en.labels, instructions: cv.translations.en.instructions, messages: cv.translations.en.messages, consent_text: null, scope_statement: cv.translations.en.scopeStatement }),
};
const view = (values: Record<string, unknown>, errors: { field: string; code: never }[] = [], language: "en" | "yo" = "en") =>
  buildFormView({ form, translations, language, values, errors });
const keys = (values: Record<string, unknown>) => view(values).flatMap((s) => s.fields.map((f) => f.key));

describe("what the CV form shows", () => {
  it("starts with only the format question and the questions every format needs", () => {
    const shown = keys({});
    expect(shown).toContain("cv_format");
    expect(shown).toContain("full_name");
    expect(shown).not.toContain("work_history");
    expect(shown).not.toContain("nysc_status");
    expect(shown).not.toContain("date_of_birth");
  });
  it("changes the questions with the chosen format", () => {
    expect(keys({ cv_format: "fresh_graduate" })).toEqual(expect.arrayContaining(["nysc_status", "projects_and_experience"]));
    expect(keys({ cv_format: "fresh_graduate" })).not.toContain("work_history");
    expect(keys({ cv_format: "academic" })).toEqual(expect.arrayContaining(["work_history", "publications", "research_interests"]));
    expect(keys({ cv_format: "private_sector" })).not.toContain("publications");
  });
  it("shows a detail question only for a personal detail the customer ticked", () => {
    expect(keys({ cv_format: "private_sector", personal_fields: ["religion"] })).toEqual(expect.arrayContaining(["religion"]));
    expect(keys({ cv_format: "private_sector", personal_fields: ["religion"] })).not.toContain("children_count");
  });
  it("uses the English text, option labels, help text and plain state names", () => {
    const fields = view({ cv_format: "public_sector", personal_fields: ["state_of_origin"] }).flatMap((s) => s.fields);
    const format = fields.find((f) => f.key === "cv_format")!;
    expect(format.label).toBe("Which CV format do you need?");
    expect(format.options?.[1]).toEqual({ value: "public_sector", label: "Public sector and government" });
    expect(format.help).toMatch(/not sure/i);
    expect(fields.find((f) => f.key === "state_of_origin")!.options?.[29]).toEqual({ value: "Oyo", label: "Oyo" });
    expect(fields.find((f) => f.key === "state_of_origin")!.sensitive).toBe(true);
  });
  it("falls back to English in a language that has no translation yet", () => {
    expect(view({}, [], "yo")[0].title).toBe("Choose your CV format");
  });
  it("marks file questions as answered later and carries errors to the right question", () => {
    const sections = buildFormView({ form, translations, language: "en", values: { cv_format: "private_sector" }, errors: [{ field: "full_name", code: "required" }] });
    const fields = sections.flatMap((s) => s.fields);
    expect(fields.find((f) => f.key === "job_advert")!.uploadLater).toBe(true);
    expect(fields.find((f) => f.key === "full_name")!.error).toBe("required");
    expect(fields.find((f) => f.key === "phone")!.error).toBeUndefined();
  });
});

describe("starting values", () => {
  it("pre-selects the usual personal details for the public sector and academic formats", () => {
    expect(applyDefaults(form, { cv_format: "public_sector" }, new Set()).personal_fields).toEqual(["date_of_birth", "sex", "marital_status", "nationality", "state_of_origin", "lga"]);
    expect(applyDefaults(form, { cv_format: "academic" }, new Set()).personal_fields).toContain("place_of_birth");
    expect(applyDefaults(form, { cv_format: "private_sector" }, new Set())).not.toHaveProperty("personal_fields");
  });
  it("follows a change of format until the customer makes their own choice", () => {
    const first = applyDefaults(form, { cv_format: "public_sector" }, new Set());
    const switched = applyDefaults(form, { ...first, cv_format: "private_sector" }, new Set());
    expect(switched).not.toHaveProperty("personal_fields");
    const own = { cv_format: "public_sector", personal_fields: ["religion"] };
    expect(applyDefaults(form, own, new Set(["personal_fields"])).personal_fields).toEqual(["religion"]);
    expect(applyDefaults(form, { ...own, cv_format: "academic" }, new Set(["personal_fields"])).personal_fields).toEqual(["religion"]);
  });
  it("does not remember an emptied selection as a default", () => {
    expect(applyDefaults(form, { cv_format: "public_sector", personal_fields: [] }, new Set(["personal_fields"])).personal_fields).toEqual([]);
  });
});

describe("the browser draft", () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { data, setItem: (k: string, v: string) => void data.set(k, v), getItem: (k: string) => data.get(k) ?? null, removeItem: (k: string) => void data.delete(k) };
  };
  const draft = { slug: "cv-writing", submissionToken: "token-0001-abcd", values: { full_name: "Ada" }, touched: ["full_name"] };
  it("saves and restores a draft, and clears it", () => {
    const s = memory();
    saveDraft(s, draft, 1_000);
    expect(loadDraft(s, "cv-writing", 2_000)).toMatchObject({ ...draft, v: 1, savedAt: 1_000 });
    clearDraft(s, "cv-writing");
    expect(loadDraft(s, "cv-writing", 2_000)).toBeNull();
  });
  it("drops a draft after two hours, or one from the future, or for another service", () => {
    const s = memory();
    saveDraft(s, draft, 1_000);
    expect(loadDraft(s, "cv-writing", 1_000 + DRAFT_TTL_MS + 1)).toBeNull();
    expect(s.data.size).toBe(0);
    saveDraft(s, draft, 10_000_000);
    expect(loadDraft(s, "cv-writing", 1_000)).toBeNull();
    saveDraft(s, draft, 1_000);
    expect(loadDraft(s, "other-service", 2_000)).toBeNull();
  });
  it("ignores damaged or tampered drafts and survives blocked storage", () => {
    const s = memory();
    for (const bad of ["{not json", JSON.stringify({ v: 1 }), JSON.stringify({ ...draft, v: 1, savedAt: 1, submissionToken: "x y" }), JSON.stringify({ ...draft, v: 1, savedAt: 1, values: [] })]) {
      s.data.set(draftKey("cv-writing"), bad);
      expect(loadDraft(s, "cv-writing", 2)).toBeNull();
    }
    const blocked = { setItem() { throw new Error("quota"); }, getItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
    expect(() => saveDraft(blocked, draft)).not.toThrow();
    expect(loadDraft(blocked, "cv-writing")).toBeNull();
    expect(() => clearDraft(blocked, "cv-writing")).not.toThrow();
  });
});

describe("money and bank details", () => {
  it("formats kobo as naira exactly", () => {
    expect(formatMinor(500000, "NGN")).toBe("₦5,000.00");
    expect(formatMinor(150050, "NGN")).toBe("₦1,500.50");
    expect(formatMinor(0, "NGN")).toBe("₦0.00");
    expect(() => formatMinor(1.5, "NGN")).toThrow();
  });
  it("shows a bank account only when every part is present and valid", () => {
    expect(bankDetailsFromConfig({ account_name: "Olutech Cyberworld", account_number: "0123456789", bank_name: "Example Bank", note: "x" })).toEqual({ accountName: "Olutech Cyberworld", accountNumber: "0123456789", bankName: "Example Bank" });
    expect(bankDetailsFromConfig({})).toBeNull();
    expect(bankDetailsFromConfig(null)).toBeNull();
    expect(bankDetailsFromConfig({ account_name: "Olutech", account_number: "12345", bank_name: "Bank" })).toBeNull();
    expect(bankDetailsFromConfig({ account_name: "Olutech", account_number: "01234567890", bank_name: "Bank" })).toBeNull();
    expect(bankDetailsFromConfig({ account_name: "O", account_number: "0123456789", bank_name: "Bank" })).toBeNull();
  });
});
