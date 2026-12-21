import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import cv from "../config/services/cv.v1.json";
import { initialValue, processAnswers, splitSensitive, validateAnswers } from "@/lib/services/answers";
import { allFields, parseFormSchema } from "@/lib/services/form-schema";
import { calculateQuote, parsePricingRules, pricingProblems, type PriceTable } from "@/lib/services/pricing";
import { blockFromRow, missingLabelKeys, requiredLabelKeys, resolveText, unusedLabelKeys } from "@/lib/services/translations";

const form = parseFormSchema(cv.formSchema);
const rules = parsePricingRules(cv.pricingRules);
const en = blockFromRow({
  labels: cv.translations.en.labels,
  instructions: cv.translations.en.instructions,
  messages: cv.translations.en.messages,
  consent_text: cv.translations.en.consentText,
  scope_statement: cv.translations.en.scopeStatement,
});
const prices: PriceTable = Object.fromEntries(cv.prices.map((p) => [p.priceKey, { offerMinor: p.listPriceMinor, listMinor: p.listPriceMinor }]));
const NOW = new Date("2026-11-30T10:00:00Z");

const base = { full_name: "Adaeze Okafor", phone: "0803 123 4567", target_role: "Accountant", education: "B.Sc. Accounting, 2022", skills: "Excel, bookkeeping", referees_choice: "on_request" };
const experienced = { ...base, work_history: "Acme Ltd, Assistant Accountant, 2022 to 2026." };
const field = (key: string) => allFields(form).find((f) => f.key === key)!;
const run = (raw: Record<string, unknown>) => processAnswers(form, raw, NOW);
const errorsOf = (raw: Record<string, unknown>) => run(raw).errors.map((e) => `${e.field}:${e.code}`);

describe("CV service definition", () => {
  it("is a consistent form, pricing and translation set", () => {
    expect(pricingProblems(rules, form)).toEqual([]);
    expect(missingLabelKeys(en, requiredLabelKeys(form, rules))).toEqual([]);
    expect(unusedLabelKeys(en, form, rules)).toEqual([]);
    for (const key of Object.keys(en.instructions)) expect(allFields(form).some((f) => `field.${f.key}` === key)).toBe(true);
  });
  it("carries the agreed commercial settings", () => {
    expect(cv.version.graceDays).toBe(14);
    expect(cv.version.deliveryMode).toBe("attachment");
    expect(rules.includedRevisions).toBe(2);
    expect(field("cv_format").options).toEqual(["private_sector", "public_sector", "academic", "fresh_graduate"]);
    expect(en.scopeStatement).toMatch(/two working days/);
    expect(en.messages["notice.summary"]).toMatch(/14 days/);
  });
  it("lists 36 states and the FCT, once each", () => {
    const states = field("state_of_origin").options!;
    expect(states).toHaveLength(37);
    expect(new Set(states).size).toBe(37);
    expect(states).toContain("Federal Capital Territory");
  });
  it("flags every personal detail and the referees as sensitive, and nothing else", () => {
    const personal = form.sections.find((s) => s.key === "personal_details")!.fields.filter((f) => f.key !== "personal_fields");
    expect(personal).toHaveLength(10);
    expect(personal.every((f) => f.sensitive)).toBe(true);
    expect(allFields(form).filter((f) => f.sensitive).map((f) => f.key).sort()).toEqual([...personal.map((f) => f.key), "referees"].sort());
  });
  it("labels the seeded prices as test placeholders", () => {
    expect(cv.pricesNote).toMatch(/^TEST PLACEHOLDER/);
  });
  it("is exactly what the committed migration contains (no drift), in the legacy form that migration was applied in", () => {
    const generated = execFileSync("node", ["scripts/build-service-seed.mjs", "config/services/cv.v1.json", "20261130000200_seed_cv_service.sql", "--stdout", "--legacy-door=1"], { encoding: "utf8" });
    expect(generated).toBe(readFileSync("supabase/migrations/20261130000200_seed_cv_service.sql", "utf8"));
  });
  it("has no door, and a seed made today names none, because services.door was dropped (patch 0017)", () => {
    expect(cv.service).not.toHaveProperty("door");
    const generated = execFileSync("node", ["scripts/build-service-seed.mjs", "config/services/cv.v1.json", "20261230000100_seed_example.sql", "--stdout"], { encoding: "utf8" });
    expect(generated).not.toMatch(/door/);
    expect(generated).toContain("insert into public.services (category_id, slug, service_class, status)");
  });
  it("refuses a definition that still carries a door", () => {
    const withDoor = JSON.stringify({ ...cv, service: { ...cv.service, door: 1 } });
    let stderr = "";
    try {
      execFileSync("node", ["--input-type=module", "-e", `import("./scripts/build-service-seed.mjs").then((m) => m.buildSeedSql(${withDoor}, "x.sql"))`], { encoding: "utf8", stdio: "pipe" });
    } catch (error) {
      stderr = String((error as { stderr?: unknown }).stderr ?? "");
    }
    expect(stderr).toContain("Definition is missing no \"door\" key");
  });
});

describe("the four CV formats", () => {
  it("private sector: asks for work history, no NYSC or academic questions, no personal details by default", () => {
    const r = run({ ...experienced, cv_format: "private_sector" });
    expect(r.errors).toEqual([]);
    const shown = r.fields.filter((f) => f.visible).map((f) => f.key);
    expect(shown).toContain("work_history");
    expect(shown).not.toContain("nysc_status");
    expect(shown).not.toContain("publications");
    expect(shown).not.toContain("date_of_birth");
    expect(initialValue(field("personal_fields"), { cv_format: "private_sector" })).toBeUndefined();
    expect(r.answers.phone).toBe("+2348031234567");
  });
  it("public sector: pre-selects the usual personal details and requires each one that is ticked", () => {
    const pre = initialValue(field("personal_fields"), { cv_format: "public_sector" }) as string[];
    expect(pre).toEqual(["date_of_birth", "sex", "marital_status", "nationality", "state_of_origin", "lga"]);
    const raw = { ...experienced, cv_format: "public_sector", personal_fields: pre };
    expect(errorsOf(raw).sort()).toEqual(["date_of_birth:required", "lga:required", "marital_status:required", "nationality:required", "sex:required", "state_of_origin:required"]);
    const full = { ...raw, date_of_birth: "1996-06-14", sex: "female", marital_status: "single", nationality: "Nigerian", state_of_origin: "Oyo", lga: "Ibadan North" };
    expect(errorsOf(full)).toEqual([]);
    expect(errorsOf({ ...full, state_of_origin: "Atlantis" })).toEqual(["state_of_origin:invalid_option"]);
    expect(errorsOf({ ...full, date_of_birth: "2099-01-01" })).toEqual(["date_of_birth:out_of_range"]);
  });
  it("lets a customer add what an employer asks for, such as number of children or religion", () => {
    const raw = { ...experienced, cv_format: "private_sector", personal_fields: ["children_count", "religion"], children_count: 2, religion: "Christianity" };
    const r = validateAnswers(form, raw, NOW);
    expect(r.ok).toBe(true);
    expect(errorsOf({ ...raw, children_count: 25 })).toEqual(["children_count:out_of_range"]);
    expect(errorsOf({ ...raw, religion: undefined })).toEqual(["religion:required"]);
  });
  it("academic: shows research and publications, and adds the academic price line", () => {
    const pre = initialValue(field("personal_fields"), { cv_format: "academic" }) as string[];
    expect(pre).toContain("place_of_birth");
    const r = run({ ...experienced, cv_format: "academic", research_interests: "Embedded systems", publications: "Two journal articles." });
    expect(r.errors).toEqual([]);
    expect(r.answers).toMatchObject({ research_interests: "Embedded systems" });
    const q = calculateQuote(rules, r.answers, prices);
    expect(q.lines.map((l) => l.key)).toEqual(["base", "academic_format"]);
    expect(q.totalMinor).toBe(700000);
  });
  it("fresh graduate: requires NYSC status and projects, and hides work history", () => {
    const grad = { ...base, cv_format: "fresh_graduate" };
    expect(errorsOf(grad).sort()).toEqual(["nysc_status:required", "projects_and_experience:required"]);
    const r = run({ ...grad, nysc_status: "currently_serving", projects_and_experience: "SIWES at a bank; final-year project on IoT.", work_history: "ignored" });
    expect(r.errors).toEqual([]);
    expect(r.answers).not.toHaveProperty("work_history");
    expect(r.ignored).toContain("work_history");
    expect(errorsOf({ ...grad, nysc_status: "graduated", projects_and_experience: "x" })).toEqual(["nysc_status:invalid_option"]);
  });
  it("answers for questions hidden by the chosen format never reach the stored answers", () => {
    const r = run({ ...experienced, cv_format: "private_sector", publications: "should vanish", nysc_status: "completed", religion: "x" });
    expect(r.answers).not.toHaveProperty("publications");
    expect(r.answers).not.toHaveProperty("nysc_status");
    expect(r.answers).not.toHaveProperty("religion");
  });
});

describe("referees, extras and price", () => {
  it("requires referee details only when the customer chooses to give them", () => {
    expect(errorsOf({ ...experienced, cv_format: "private_sector", referees_choice: "provide" })).toEqual(["referees:required"]);
    expect(errorsOf({ ...experienced, cv_format: "private_sector", referees_choice: "provide", referees: "Dr A, Head of Finance, 0803 000 0000" })).toEqual([]);
    expect(errorsOf({ ...experienced, cv_format: "private_sector", referees_choice: "maybe" })).toEqual(["referees_choice:invalid_option"]);
  });
  it("quotes private sector with a cover letter and extra revisions, in kobo", () => {
    const r = run({ ...experienced, cv_format: "private_sector", add_cover_letter: true, extra_revisions: 2 });
    const q = calculateQuote(rules, r.answers, prices);
    expect(q.lines.map((l) => [l.key, l.quantity, l.amountMinor])).toEqual([["base", 1, 500000], ["cover_letter", 1, 300000], ["extra_revisions", 2, 300000]]);
    expect(q.totalMinor).toBe(1100000);
    expect(q.currency).toBe("NGN");
    expect(calculateQuote(rules, run({ ...experienced, cv_format: "private_sector" }).answers, prices).totalMinor).toBe(500000);
    expect(errorsOf({ ...experienced, cv_format: "private_sector", extra_revisions: 6 })).toEqual(["extra_revisions:out_of_range"]);
  });
  it("separates what must be encrypted from ordinary answers before anything is stored", () => {
    const r = run({ ...experienced, cv_format: "public_sector", personal_fields: ["date_of_birth", "state_of_origin"], date_of_birth: "1996-06-14", state_of_origin: "Oyo", referees_choice: "provide", referees: "Dr A" });
    const { plain, sensitive } = splitSensitive(form, r.answers);
    expect(Object.keys(sensitive).sort()).toEqual(["date_of_birth", "referees", "state_of_origin"]);
    expect(plain).toMatchObject({ full_name: "Adaeze Okafor", cv_format: "public_sector" });
    expect(plain).not.toHaveProperty("date_of_birth");
  });
  it("serves English text, and falls back to it in languages not yet translated", () => {
    expect(resolveText({ en }, "yo", "labels", "field.full_name")).toEqual({ text: "Full name", language: "en", fellBack: true });
    expect(resolveText({ en }, "en", "instructions", "field.personal_fields")?.text).toMatch(/only what the employer asks for/i);
  });
});
