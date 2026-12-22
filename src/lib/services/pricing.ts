/**
 * Price calculation (specification Sections 8 and 10, amendment A1).
 *
 * `service_versions.pricing_rules` holds structure only. Amounts come from the price history (`current_prices`) and are
 * passed in, so a price change never edits a published version. The result mirrors `price_lines`: whole minor units
 * (kobo), the standard price kept beside the price charged, so a promotion can be audited later.
 * Besides the four rule types in the specification, `fee` is a line always charged, so official fees show separately (A27). Only these exist; anything else needs code, and that limit is stated openly.
 */
import { z } from "zod";
import { evaluateCondition, type Answers } from "./answers";
import { conditionFields, conditionSchema, keySchema, type FormSchema } from "./form-schema";
import { allFields } from "./form-schema";

const lineRule = z
  .object({
    key: keySchema,
    type: z.enum(["base", "fee", "per_unit", "add_on", "conditional"]),
    priceKey: keySchema,
    /** add_on and conditional lines apply only when this holds. */
    when: conditionSchema.optional(),
    /** per_unit lines multiply the price by this number field. */
    quantityField: keySchema.optional(),
    maxQuantity: z.number().int().positive().max(100).default(20),
  })
  .strict();

export const pricingRulesSchema = z
  .object({
    currency: z.string().regex(/^[A-Z]{3}$/),
    /** Revisions included in the price. Shown to the customer; the revision loop enforces it. */
    includedRevisions: z.number().int().min(0).max(10).optional(),
    lines: z.array(lineRule).min(1).max(20),
  })
  .strict()
  .superRefine((rules, ctx) => {
    const problem = (message: string) => ctx.addIssue({ code: "custom", message });
    const keys = new Set<string>();
    let bases = 0;
    for (const l of rules.lines) {
      if (keys.has(l.key)) problem(`duplicate line key "${l.key}"`);
      keys.add(l.key);
      if (l.type === "base") {
        bases += 1;
        if (l.when || l.quantityField) problem(`base line "${l.key}" cannot have a condition or quantity`);
      }
      if (l.type === "fee" && (l.when || l.quantityField)) problem(`fee line "${l.key}" is always charged, so it takes no condition or quantity`);
      if ((l.type === "add_on" || l.type === "conditional") && !l.when) problem(`${l.type} line "${l.key}" needs a "when" condition`);
      if (l.type === "per_unit" && !l.quantityField) problem(`per_unit line "${l.key}" needs a quantityField`);
      if (l.type !== "per_unit" && l.quantityField) problem(`only per_unit lines take a quantityField ("${l.key}")`);
    }
    if (bases !== 1) problem(`exactly one base line is required, found ${bases}`);
  });

export type PricingRules = z.output<typeof pricingRulesSchema>;

export function parsePricingRules(input: unknown): PricingRules {
  const result = pricingRulesSchema.safeParse(input);
  if (!result.success) throw new Error(`Invalid pricing rules: ${result.error.issues.map((i) => i.message).join("; ")}`);
  return result.data;
}

/** Problems that only show when the rules are read together with the form they price. Empty means consistent. */
export function pricingProblems(rules: PricingRules, form: FormSchema): string[] {
  const fields = new Map(allFields(form).map((f) => [f.key, f]));
  const out: string[] = [];
  for (const l of rules.lines) {
    for (const name of l.when ? conditionFields(l.when) : []) {
      if (!fields.has(name)) out.push(`line "${l.key}" depends on "${name}", which is not in the form`);
    }
    if (l.quantityField) {
      const f = fields.get(l.quantityField);
      if (!f) out.push(`line "${l.key}" uses quantityField "${l.quantityField}", which is not in the form`);
      else if (f.type !== "number" || !f.integer) out.push(`quantityField "${l.quantityField}" must be a whole-number field`);
    }
  }
  return out;
}

export type PriceTable = Record<string, { offerMinor: number; listMinor: number }>;
export type QuotedLine = {
  lineType: "base" | "per_unit" | "add_on" | "adjustment";
  key: string;
  priceKey: string;
  /** Translation key for the line's description, for example "price.base". */
  descriptionKey: string;
  quantity: number;
  unitAmountMinor: number;
  listUnitAmountMinor: number;
  amountMinor: number;
};
export type Quote = { currency: string; lines: QuotedLine[]; totalMinor: number; includedRevisions: number | null };

export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingError";
  }
}

const LINE_TYPE = { base: "base", fee: "add_on", per_unit: "per_unit", add_on: "add_on", conditional: "adjustment" } as const;

/** Pass cleaned answers from `validateAnswers`, so hidden questions cannot change the price. */
export function calculateQuote(rules: PricingRules, answers: Answers, prices: PriceTable): Quote {
  const lines: QuotedLine[] = [];
  for (const rule of rules.lines) {
    if (rule.when && !evaluateCondition(rule.when, answers)) continue;

    let quantity = 1;
    if (rule.type === "per_unit") {
      const given = answers[rule.quantityField as string];
      if (given === undefined || given === 0) continue;
      if (typeof given !== "number" || !Number.isInteger(given) || given < 0 || given > rule.maxQuantity) {
        throw new PricingError(`Quantity for "${rule.key}" must be a whole number from 0 to ${rule.maxQuantity}.`);
      }
      quantity = given;
    }

    const price = prices[rule.priceKey];
    if (!price) throw new PricingError(`No price is set for "${rule.priceKey}".`);
    for (const n of [price.offerMinor, price.listMinor]) {
      if (!Number.isSafeInteger(n) || n < 0) throw new PricingError(`The price for "${rule.priceKey}" is not a valid whole amount.`);
    }
    if (price.offerMinor > price.listMinor) throw new PricingError(`The offer price for "${rule.priceKey}" is above its list price.`);

    const amountMinor = price.offerMinor * quantity;
    if (!Number.isSafeInteger(amountMinor)) throw new PricingError(`The amount for "${rule.key}" is too large.`);
    lines.push({
      lineType: LINE_TYPE[rule.type],
      key: rule.key,
      priceKey: rule.priceKey,
      descriptionKey: `price.${rule.key}`,
      quantity,
      unitAmountMinor: price.offerMinor,
      listUnitAmountMinor: price.listMinor,
      amountMinor,
    });
  }
  const totalMinor = lines.reduce((sum, l) => sum + l.amountMinor, 0);
  if (!Number.isSafeInteger(totalMinor)) throw new PricingError("The total is too large.");
  return { currency: rules.currency, lines, totalMinor, includedRevisions: rules.includedRevisions ?? null };
}
