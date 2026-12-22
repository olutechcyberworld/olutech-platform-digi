import { describe, expect, it } from "vitest";
import { processAnswers } from "../src/lib/services/answers";
import nerd from "../config/services/nerd.v1.json";
import { parseFormSchema } from "../src/lib/services/form-schema";
import { calculateQuote, parsePricingRules, pricingProblems } from "../src/lib/services/pricing";
import { parseWorkflow } from "../src/lib/workflow/definition";

describe("NERD service", () => {
  const rules = parsePricingRules(nerd.pricingRules);
  const prices = Object.fromEntries(nerd.prices.map((p) => [p.priceKey, { offerMinor: p.listPriceMinor, listMinor: p.listPriceMinor }]));
  it("totals ₦10,000 in separate lines, with no express option", () => {
    const quote = calculateQuote(rules, {}, prices);
    expect(quote.lines.map((l) => l.amountMinor)).toEqual([252000, 475000, 250000, 23000]);
    expect(quote.totalMinor).toBe(1000000);
  });
  it("carries the deletion notice a request needs before it can be submitted", () => {
    expect(nerd.translations.en.messages["notice.summary"]).toMatch(/delete/);
  });
  it("accepts only an 11-digit NIN", () => {
    const form = parseFormSchema(nerd.formSchema);
    const errorFor = (nin: string) => processAnswers(form, { nin }).errors.find((e) => e.field === "nin")?.code;
    expect(errorFor("12345678901")).toBeUndefined();
    expect(errorFor("1234567890")).toBe("too_short");
    expect(errorFor("123456789012")).toBe("too_long");
    expect(errorFor("1234567890a")).toBe("invalid_characters");
  });
  it("has a consistent form and workflow", () => {
    expect(pricingProblems(rules, parseFormSchema(nerd.formSchema))).toEqual([]);
    expect(() => parseWorkflow(nerd.workflow)).not.toThrow();
  });
});
