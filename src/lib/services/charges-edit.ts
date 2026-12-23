import { parseFormSchema, type FormSchema } from "./form-schema";
import { parsePricingRules, pricingProblems, type PricingRules } from "./pricing";
import { parseWorkflow } from "../workflow/definition";

type Draft = { form: FormSchema; rules: PricingRules; workflow: unknown; labels: Record<string, string> };

const naira = (v: string) => {
  if (!/^\d{1,7}$/.test(v)) throw new Error("amount");
  return Number(v) * 100;
};

/** Renames, adds and removes charges, and switches express on or off. Returns the new draft and any new amounts. */
export function editCharges(draft: Draft, data: FormData) {
  const text = (k: string) => String(data.get(k) ?? "").trim();
  const labels = { ...draft.labels };
  const prices: Record<string, number> = {};
  const lines = draft.rules.lines.filter((l) => l.key !== "express" && !(l.type === "fee" && data.get(`drop.${l.key}`) === "on"));
  for (const l of lines) if (text(`charge.${l.key}`)) labels[`price.${l.priceKey}`] = text(`charge.${l.key}`).slice(0, 120);

  const added = text("newCharge");
  if (added) {
    const key = added.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 50);
    if (!key || key === "express" || lines.some((l) => l.key === key || l.priceKey === key)) throw new Error("charge name");
    lines.push({ key, type: "fee", priceKey: key, maxQuantity: 20 });
    labels[`price.${key}`] = added.slice(0, 120);
    prices[key] = naira(text("newAmount"));
  }

  const sections = draft.form.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => f.key !== "express") })).filter((s) => s.fields.length > 0);
  const workflow = structuredClone(draft.workflow) as { stages: { turnaroundWorkingDays?: number; expressHours?: number }[] };
  for (const stage of workflow.stages) delete stage.expressHours;

  if (data.get("express") === "on") {
    const hours = Number(text("expressHours"));
    const task = workflow.stages.find((s) => s.turnaroundWorkingDays);
    if (!Number.isInteger(hours) || hours < 1 || hours > 23 || !task) throw new Error("express hours");
    task.expressHours = hours;
    sections[sections.length - 1]!.fields.push({ key: "express", type: "checkbox", required: false, sensitive: false, optionLabels: "translated" });
    labels["field.express"] = `Express: deliver within ${hours} ${hours === 1 ? "hour" : "hours"} instead of 24`;
    labels["price.express"] = "Express channel";
    lines.push({ key: "express", type: "conditional", priceKey: "express", when: { field: "express", equals: true }, maxQuantity: 20 });
    prices.express = naira(text("expressFee"));
  }

  const form = parseFormSchema({ version: 1, sections });
  const rules = parsePricingRules({ ...draft.rules, lines });
  if (pricingProblems(rules, form).length > 0) throw new Error("charges");
  parseWorkflow(workflow);
  return { form, rules, workflow, labels, prices };
}
