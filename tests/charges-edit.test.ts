import { describe, expect, it } from "vitest";
import nerd from "../config/services/nerd.v1.json";
import { editCharges } from "../src/lib/services/charges-edit";
import { parseFormSchema } from "../src/lib/services/form-schema";
import { calculateQuote, parsePricingRules } from "../src/lib/services/pricing";
import { parseWorkflow, turnaroundDue } from "../src/lib/workflow/definition";

const draft = { form: parseFormSchema(nerd.formSchema), rules: parsePricingRules(nerd.pricingRules), workflow: nerd.workflow, labels: nerd.translations.en.labels };
const data = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
};

describe("charges editor", () => {
  it("adds express as an optional charge with its own deadline", () => {
    const r = editCharges(draft, data({ express: "on", expressFee: "1000", expressHours: "2" }));
    const prices = Object.fromEntries(["enrolment_fee", "upload_fee", "service", "payment_charges", "express"].map((k) => [k, { offerMinor: 100, listMinor: 100 }]));
    expect(r.prices).toEqual({ express: 100000 });
    expect(calculateQuote(r.rules, {}, prices).totalMinor).toBe(400);
    expect(calculateQuote(r.rules, { express: true }, prices).totalMinor).toBe(500);
    const at = new Date("2026-12-11T10:00:00Z");
    expect(turnaroundDue(parseWorkflow(r.workflow), at, true)?.toISOString()).toBe("2026-12-11T12:00:00.000Z");
    expect(turnaroundDue(parseWorkflow(r.workflow), at)?.toISOString()).toBe("2026-12-12T10:00:00.000Z");
  });
  it("renames, removes and adds charges, but keeps the base line", () => {
    const r = editCharges(draft, data({ "charge.service": "Design fee", "drop.upload_fee": "on", "drop.service": "on", newCharge: "Cover letter", newAmount: "2500" }));
    expect(r.rules.lines.map((l) => l.key)).toEqual(["enrolment_fee", "service", "payment_charges", "cover_letter"]);
    expect(r.labels["price.service"]).toBe("Design fee");
    expect(r.prices).toEqual({ cover_letter: 250000 });
  });
});
