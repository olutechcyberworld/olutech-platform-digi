/**
 * Translation blocks (specification Section 7). Each service version carries text per language. A missing text falls back
 * to English and says so, so the admin console can flag it. A language counts as complete only when every required key
 * is present; marking it complete also needs a named reviewer, which the database enforces.
 */
import type { Locale } from "@/lib/i18n";
import type { FormSchema } from "./form-schema";
import type { PricingRules } from "./pricing";

export type TranslationBlock = {
  labels: Record<string, string>;
  instructions: Record<string, string>;
  messages: Record<string, string>;
  consentText: string | null;
  scopeStatement: string | null;
};
export type TranslationSet = Partial<Record<Locale, TranslationBlock>>;
export type TextKind = "labels" | "instructions" | "messages";
export type ResolvedText = { text: string; language: Locale; fellBack: boolean };

export function resolveText(set: TranslationSet, language: Locale, kind: TextKind, key: string): ResolvedText | undefined {
  const wanted = set[language]?.[kind][key];
  if (wanted !== undefined && wanted !== "") return { text: wanted, language, fellBack: false };
  const english = set.en?.[kind][key];
  if (english !== undefined && english !== "") return { text: english, language: "en", fellBack: language !== "en" };
  return undefined;
}

type Row = {
  labels: Record<string, string> | null;
  instructions: Record<string, string> | null;
  messages: Record<string, string> | null;
  consent_text: string | null;
  scope_statement: string | null;
};

/** Converts a `service_translations` row into a block. */
export function blockFromRow(row: Row): TranslationBlock {
  return {
    labels: row.labels ?? {},
    instructions: row.instructions ?? {},
    messages: row.messages ?? {},
    consentText: row.consent_text,
    scopeStatement: row.scope_statement,
  };
}

/** The label keys a version needs in every language it is published in. Help text (instructions) is optional. */
export function requiredLabelKeys(form: FormSchema, pricing?: PricingRules): string[] {
  const keys = ["service.name"];
  for (const section of form.sections) {
    keys.push(`section.${section.key}`);
    for (const f of section.fields) {
      keys.push(`field.${f.key}`);
      if ((f.type === "select" || f.type === "multi_select") && f.optionLabels === "translated") {
        for (const option of f.options ?? []) keys.push(`option.${f.key}.${option}`);
      }
    }
  }
  for (const line of pricing?.lines ?? []) keys.push(`price.${line.key}`);
  return keys;
}

export function missingLabelKeys(block: TranslationBlock | undefined, required: string[]): string[] {
  return required.filter((key) => !block?.labels[key]);
}

/** Label keys in a block that no field, section or price line uses, which usually means a typo or a deleted question. */
export function unusedLabelKeys(block: TranslationBlock, form: FormSchema, pricing?: PricingRules): string[] {
  const used = new Set(requiredLabelKeys(form, pricing));
  return Object.keys(block.labels).filter((k) => !used.has(k));
}
