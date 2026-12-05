import { describe, expect, it } from "vitest";
import { evaluateCondition, initialValue, normalisePhone, processAnswers, splitSensitive, validateAnswers } from "@/lib/services/answers";
import { parseFormSchema } from "@/lib/services/form-schema";
import { calculateQuote, parsePricingRules, pricingProblems, PricingError, type PriceTable } from "@/lib/services/pricing";
import { missingLabelKeys, requiredLabelKeys, resolveText, unusedLabelKeys, type TranslationBlock, type TranslationSet } from "@/lib/services/translations";

const NOW = new Date("2026-11-30T10:00:00Z");

/** A small form that exercises every field type and the conditional rules. */
const demo = parseFormSchema({
  version: 1,
  sections: [
    {
      key: "main",
      fields: [
        { key: "kind", type: "select", required: true, options: ["a", "b"] },
        { key: "name", type: "text", required: true, minLength: 2, maxLength: 10 },
        { key: "story", type: "long_text", maxLength: 20 },
        { key: "mail", type: "email" },
        { key: "tel", type: "phone" },
        { key: "born", type: "date", minDate: "1900-01-01", maxDate: "today", sensitive: true },
        { key: "kids", type: "number", integer: true, min: 0, max: 5 },
        { key: "tags", type: "multi_select", options: ["x", "y", "z"], maxSelected: 2 },
        { key: "agree", type: "checkbox", required: true },
        { key: "only_b", type: "text", required: true, showIf: { field: "kind", equals: "b" } },
        { key: "upload", type: "file", accept: ["application/pdf"], maxFiles: 1 },
      ],
    },
  ],
});
const good = { kind: "a", name: "Ada", agree: true };

describe("form definitions", () => {
  const bad = (sections: unknown) => () => parseFormSchema({ version: 1, sections });
  it("rejects a condition on a later or missing question", () => {
    expect(bad([{ key: "s", fields: [{ key: "a", type: "text", showIf: { field: "b", equals: "x" } }, { key: "b", type: "text" }] }])).toThrow(/does not appear earlier/);
  });
  it("rejects a condition that names an option that does not exist", () => {
    expect(bad([{ key: "s", fields: [{ key: "a", type: "select", options: ["x"] }, { key: "b", type: "text", showIf: { field: "a", equals: "typo" } }] }])).toThrow(/not an option/);
    expect(bad([{ key: "s", fields: [{ key: "a", type: "text" }, { key: "b", type: "text", showIf: { field: "a", includes: "x" } }] }])).toThrow(/multi_select/);
  });
  it("rejects duplicates, missing options and settings on the wrong field type", () => {
    expect(bad([{ key: "s", fields: [{ key: "a", type: "text" }, { key: "a", type: "text" }] }])).toThrow(/duplicate field/);
    expect(bad([{ key: "s", fields: [{ key: "a", type: "select" }] }])).toThrow(/needs options/);
    expect(bad([{ key: "s", fields: [{ key: "a", type: "text", min: 1 }] }])).toThrow(/number only/);
    expect(bad([{ key: "s", fields: [{ key: "a", type: "select", options: ["x", "x"] }] }])).toThrow(/unique/);
    expect(bad([{ key: "s", fields: [{ key: "a", type: "number", min: 5, max: 1 }] }])).toThrow(/above max/);
    expect(bad([{ key: "s", fields: [{ key: "a", type: "select", options: ["x"], defaults: [{ value: "nope" }] }] }])).toThrow(/default/);
    expect(bad([{ key: "s", fields: [{ key: "Bad-Key", type: "text" }] }])).toThrow();
    expect(bad([{ key: "s", fields: [{ key: "a", type: "text", surprise: 1 }] }])).toThrow();
  });
  it("evaluates conditions", () => {
    expect(evaluateCondition({ all: [{ field: "a", equals: 1 }, { any: [{ field: "b", in: ["x", "y"] }, { field: "c", includes: "k" }] }] }, { a: 1, b: "z", c: ["k"] })).toBe(true);
    expect(evaluateCondition({ field: "a", equals: false }, {})).toBe(false);
    expect(evaluateCondition({ field: "a", includes: "k" }, { a: "k" })).toBe(false);
  });
});

describe("answer validation", () => {
  it("accepts a minimal valid set and normalises values", () => {
    const r = validateAnswers(demo, { ...good, name: "  Ada  ", mail: " ADA@Example.COM ", tel: "0803 123 4567", tags: ["x", "x", "y"] }, NOW);
    expect(r).toMatchObject({ ok: true, answers: { name: "Ada", mail: "ada@example.com", tel: "+2348031234567", tags: ["x", "y"], agree: true } });
  });
  it("reports required, length and character problems by code", () => {
    const codes = (raw: Record<string, unknown>) => {
      const r = validateAnswers(demo, raw, NOW);
      return r.ok ? [] : r.errors.map((e) => `${e.field}:${e.code}`);
    };
    expect(codes({})).toEqual(["kind:required", "name:required", "agree:required"]);
    expect(codes({ ...good, name: "A" })).toEqual(["name:too_short"]);
    expect(codes({ ...good, name: "x".repeat(11) })).toEqual(["name:too_long"]);
    expect(codes({ ...good, name: "line\nbreak" })).toEqual(["name:invalid_characters"]);
    expect(codes({ ...good, name: "bad\u0000char" })).toEqual(["name:invalid_characters"]);
    expect(codes({ ...good, story: "fine\nmultiline" })).toEqual([]);
    expect(codes({ ...good, agree: false })).toEqual(["agree:required"]);
    expect(codes({ ...good, agree: "yes" })).toEqual(["agree:wrong_type"]);
    expect(codes({ ...good, name: 5 })).toEqual(["name:wrong_type"]);
  });
  it("counts characters, not bytes, and normalises accented names", () => {
    expect(validateAnswers(demo, { ...good, name: "😀😀😀😀😀😀😀😀😀😀" }, NOW).ok).toBe(true);
    const decomposed = "Ade\u0301ba\u0301yo\u0323";
    const r = validateAnswers(demo, { ...good, name: decomposed }, NOW);
    expect(r.ok && r.answers.name).toBe(decomposed.normalize("NFC"));
  });
  it("checks email, phone, date, number, select and multi-select", () => {
    const code = (field: string, value: unknown) => {
      const r = validateAnswers(demo, { ...good, [field]: value }, NOW);
      return r.ok ? "ok" : r.errors[0].code;
    };
    expect(code("mail", "not an email")).toBe("invalid_email");
    expect(code("mail", "a@b.c,d@e.f")).toBe("invalid_email");
    expect(code("tel", "12345")).toBe("invalid_phone");
    expect(code("born", "2026-02-30")).toBe("invalid_date");
    expect(code("born", "1996-06-14")).toBe("ok");
    expect(code("born", "2024-02-29")).toBe("ok");
    expect(code("born", "2026-11-30")).toBe("ok");
    expect(code("born", "2026-12-01")).toBe("out_of_range");
    expect(code("born", "1899-12-31")).toBe("out_of_range");
    expect(code("kids", 2.5)).toBe("not_integer");
    expect(code("kids", 6)).toBe("out_of_range");
    expect(code("kids", "3")).toBe("wrong_type");
    expect(code("kids", Number.NaN)).toBe("wrong_type");
    expect(code("kind", "c")).toBe("invalid_option");
    expect(code("tags", ["x", "q"])).toBe("invalid_option");
    expect(code("tags", ["x", "y", "z"])).toBe("too_many_selected");
    expect(code("tags", "x")).toBe("wrong_type");
  });
  it("normalises Nigerian and international phone numbers", () => {
    expect(normalisePhone("0803 123 4567")).toBe("+2348031234567");
    expect(normalisePhone("+234 803-123-4567")).toBe("+2348031234567");
    expect(normalisePhone("2348031234567")).toBe("+2348031234567");
    expect(normalisePhone("+44 20 7946 0958")).toBe("+442079460958");
    expect(normalisePhone("803 123 4567")).toBeNull();
    expect(normalisePhone("+0123456789")).toBeNull();
  });
  it("drops answers to hidden questions and does not enforce hidden requirements", () => {
    const a = processAnswers(demo, { ...good, only_b: "secret" }, NOW);
    expect(a.errors).toEqual([]);
    expect(a.answers).not.toHaveProperty("only_b");
    expect(a.ignored).toContain("only_b");
    const b = processAnswers(demo, { ...good, kind: "b" }, NOW);
    expect(b.errors).toEqual([{ field: "only_b", code: "required" }]);
  });
  it("ignores unknown keys and file fields, and never lets them into the answers", () => {
    const r = processAnswers(demo, { ...good, upload: "fake.pdf", __proto__x: 1, surprise: "x" }, NOW);
    expect(r.answers).not.toHaveProperty("upload");
    expect(r.answers).not.toHaveProperty("surprise");
    expect(r.ignored).toEqual(expect.arrayContaining(["upload", "surprise"]));
  });
  it("stores an unticked optional checkbox as false and splits sensitive answers", () => {
    const f = parseFormSchema({ version: 1, sections: [{ key: "s", fields: [{ key: "opt", type: "checkbox" }, { key: "secret", type: "text", sensitive: true }, { key: "open", type: "text" }] }] });
    const r = validateAnswers(f, { secret: "s", open: "o" });
    expect(r.ok && r.answers).toEqual({ opt: false, secret: "s", open: "o" });
    expect(splitSensitive(f, { opt: false, secret: "s", open: "o" })).toEqual({ plain: { opt: false, open: "o" }, sensitive: { secret: "s" } });
  });
  it("gives starting values from defaults without applying them at validation", () => {
    const f = parseFormSchema({ version: 1, sections: [{ key: "s", fields: [
      { key: "k", type: "select", options: ["p", "q"] },
      { key: "d", type: "multi_select", options: ["x", "y"], defaults: [{ when: { field: "k", equals: "q" }, value: ["x"] }] }] }] });
    const field = f.sections[0].fields[1];
    expect(initialValue(field, { k: "q" })).toEqual(["x"]);
    expect(initialValue(field, { k: "p" })).toBeUndefined();
    expect(validateAnswers(f, { k: "q" })).toMatchObject({ ok: true, answers: { k: "q" } });
  });
});

describe("price calculation", () => {
  const form = parseFormSchema({ version: 1, sections: [{ key: "s", fields: [
    { key: "tier", type: "select", options: ["basic", "pro"] },
    { key: "express", type: "checkbox" },
    { key: "pages", type: "number", integer: true, min: 0, max: 10 }] }] });
  const rules = parsePricingRules({ currency: "NGN", includedRevisions: 2, lines: [
    { key: "base", type: "base", priceKey: "base" },
    { key: "pro_tier", type: "conditional", priceKey: "pro", when: { field: "tier", equals: "pro" } },
    { key: "express", type: "add_on", priceKey: "express", when: { field: "express", equals: true } },
    { key: "pages", type: "per_unit", priceKey: "page", quantityField: "pages", maxQuantity: 10 }] });
  const prices: PriceTable = { base: { offerMinor: 100000, listMinor: 100000 }, pro: { offerMinor: 50000, listMinor: 50000 }, express: { offerMinor: 20000, listMinor: 20000 }, page: { offerMinor: 7500, listMinor: 7500 } };
  const quote = (raw: Record<string, unknown>, table = prices) => {
    const r = validateAnswers(form, raw);
    if (!r.ok) throw new Error("answers invalid");
    return calculateQuote(rules, r.answers, table);
  };

  it("charges only what applies and types each line like price_lines", () => {
    expect(quote({}).totalMinor).toBe(100000);
    const q = quote({ tier: "pro", express: true, pages: 3 });
    expect(q.lines.map((l) => [l.lineType, l.key, l.quantity, l.amountMinor])).toEqual([
      ["base", "base", 1, 100000], ["adjustment", "pro_tier", 1, 50000], ["add_on", "express", 1, 20000], ["per_unit", "pages", 3, 22500]]);
    expect(q.totalMinor).toBe(192500);
    expect(q.includedRevisions).toBe(2);
    expect(q.lines[0].descriptionKey).toBe("price.base");
  });
  it("charges the offer price and keeps the list price beside it", () => {
    const q = quote({}, { ...prices, base: { offerMinor: 80000, listMinor: 100000 } });
    expect(q.lines[0]).toMatchObject({ unitAmountMinor: 80000, listUnitAmountMinor: 100000, amountMinor: 80000 });
  });
  it("refuses a quote it cannot price correctly", () => {
    const withoutExpress = Object.fromEntries(Object.entries(prices).filter(([key]) => key !== "express")) as PriceTable;
    expect(() => quote({ express: true }, withoutExpress)).toThrow(PricingError);
    expect(() => quote({}, { ...prices, base: { offerMinor: 200000, listMinor: 100000 } })).toThrow(/above its list price/);
    expect(() => quote({}, { ...prices, base: { offerMinor: 1.5, listMinor: 2 } })).toThrow(/whole amount/);
    expect(() => calculateQuote(rules, { pages: 11 }, prices)).toThrow(/whole number from 0 to 10/);
    expect(() => calculateQuote(rules, { pages: -1 }, prices)).toThrow(PricingError);
  });
  it("is not changed by answers to hidden questions", () => {
    const f2 = parseFormSchema({ version: 1, sections: [{ key: "s", fields: [
      { key: "tier", type: "select", options: ["basic", "pro"] }, { key: "pro_only", type: "checkbox", showIf: { field: "tier", equals: "pro" } }] }] });
    const r2 = parsePricingRules({ currency: "NGN", lines: [{ key: "base", type: "base", priceKey: "base" }, { key: "x", type: "add_on", priceKey: "express", when: { field: "pro_only", equals: true } }] });
    const cleaned = validateAnswers(f2, { tier: "basic", pro_only: true });
    expect(cleaned.ok && calculateQuote(r2, cleaned.ok ? cleaned.answers : {}, prices).totalMinor).toBe(100000);
  });
  it("rejects rule sets that cannot work, alone and against the form", () => {
    const rule = (lines: unknown) => () => parsePricingRules({ currency: "NGN", lines });
    expect(rule([{ key: "a", type: "add_on", priceKey: "a", when: { field: "x", equals: 1 } }])).toThrow(/exactly one base/);
    expect(rule([{ key: "b", type: "base", priceKey: "b" }, { key: "c", type: "base", priceKey: "c" }])).toThrow(/exactly one base/);
    expect(rule([{ key: "b", type: "base", priceKey: "b" }, { key: "a", type: "add_on", priceKey: "a" }])).toThrow(/needs a "when"/);
    expect(rule([{ key: "b", type: "base", priceKey: "b" }, { key: "u", type: "per_unit", priceKey: "u" }])).toThrow(/quantityField/);
    expect(rule([{ key: "b", type: "base", priceKey: "b" }, { key: "b", type: "add_on", priceKey: "z", when: { field: "x", equals: 1 } }])).toThrow(/duplicate/);
    expect(pricingProblems(rules, form)).toEqual([]);
    const broken = parsePricingRules({ currency: "NGN", lines: [{ key: "b", type: "base", priceKey: "b" }, { key: "u", type: "per_unit", priceKey: "u", quantityField: "tier" }, { key: "g", type: "add_on", priceKey: "g", when: { field: "ghost", equals: true } }] });
    expect(pricingProblems(broken, form)).toEqual(expect.arrayContaining([expect.stringMatching(/whole-number/), expect.stringMatching(/"ghost"/)]));
  });
});

describe("translations", () => {
  const block = (labels: Record<string, string>): TranslationBlock => ({ labels, instructions: {}, messages: {}, consentText: null, scopeStatement: null });
  const set: TranslationSet = { en: block({ a: "Hello", b: "Bye" }), yo: block({ a: "Bawo" }) };
  it("uses the requested language and falls back to English, saying so", () => {
    expect(resolveText(set, "yo", "labels", "a")).toEqual({ text: "Bawo", language: "yo", fellBack: false });
    expect(resolveText(set, "yo", "labels", "b")).toEqual({ text: "Bye", language: "en", fellBack: true });
    expect(resolveText(set, "ha", "labels", "a")).toEqual({ text: "Hello", language: "en", fellBack: true });
    expect(resolveText(set, "en", "labels", "a")?.fellBack).toBe(false);
    expect(resolveText(set, "yo", "labels", "none")).toBeUndefined();
    expect(resolveText({ en: block({ a: "" }) }, "en", "labels", "a")).toBeUndefined();
  });
  it("lists the label keys a form needs and the ones missing or unused", () => {
    const form = parseFormSchema({ version: 1, sections: [{ key: "s", fields: [
      { key: "f", type: "select", options: ["o1", "o2"] }, { key: "t", type: "text" },
      { key: "st", type: "select", options: ["Oyo"], optionLabels: "literal" }] }] });
    const keys = requiredLabelKeys(form);
    expect(keys).toEqual(["service.name", "section.s", "field.f", "option.f.o1", "option.f.o2", "field.t", "field.st"]);
    expect(missingLabelKeys(block({ "service.name": "X", "field.f": "F" }), keys)).toContain("option.f.o2");
    expect(missingLabelKeys(undefined, keys)).toEqual(keys);
    expect(unusedLabelKeys(block({ "service.name": "X", "field.gone": "?" }), form)).toEqual(["field.gone"]);
  });
});
