/**
 * What the request form shows for the answers entered so far. Pure: the React form only draws this structure,
 * so the rules (which questions appear, which defaults apply, which text is used) are tested without a browser.
 */
import type { Locale } from "@/lib/i18n";
import { initialValue, processAnswers, type AnswerError, type AnswerErrorCode, type AnswerValue } from "@/lib/services/answers";
import { allFields, type FieldType, type FormSchema } from "@/lib/services/form-schema";
import { resolveText, type TranslationSet } from "@/lib/services/translations";

export type ViewOption = { value: string; label: string };
export type ViewField = {
  key: string;
  type: FieldType;
  digits?: number;
  label: string;
  help?: string;
  required: boolean;
  sensitive: boolean;
  options?: ViewOption[];
  /** The value as typed so far (not yet cleaned). */
  value: AnswerValue | undefined;
  error?: AnswerErrorCode;
  /** File questions are answered on the next step, after the request exists, so the form only explains them. */
  uploadLater: boolean;
};
export type ViewSection = { key: string; title: string; fields: ViewField[] };

/**
 * Starting values from the form's defaults for every question the customer has not touched themselves.
 * Recomputed on each change, so choosing a different CV format changes untouched defaults but never overwrites a choice.
 */
export function applyDefaults(form: FormSchema, values: Record<string, unknown>, touched: ReadonlySet<string>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values };
  for (const field of allFields(form)) {
    if (!field.defaults || touched.has(field.key)) continue;
    const start = initialValue(field, processAnswers(form, out).answers);
    if (start === undefined) delete out[field.key];
    else out[field.key] = start;
  }
  return out;
}

export function buildFormView(args: {
  form: FormSchema;
  translations: TranslationSet;
  language: Locale;
  values: Record<string, unknown>;
  errors?: AnswerError[];
}): ViewSection[] {
  const { form, translations, language, values } = args;
  const visible = new Set(processAnswers(form, values).fields.filter((f) => f.visible).map((f) => f.key));
  const errorFor = new Map((args.errors ?? []).map((e) => [e.field, e.code]));
  const text = (kind: "labels" | "instructions", key: string) => resolveText(translations, language, kind, key)?.text;

  const sections: ViewSection[] = [];
  for (const section of form.sections) {
    const fields: ViewField[] = [];
    for (const f of section.fields) {
      if (!visible.has(f.key)) continue;
      const hasOptions = f.type === "select" || f.type === "multi_select";
      const raw = values[f.key];
      fields.push({
        key: f.key,
        type: f.type,
        label: text("labels", `field.${f.key}`) ?? f.key,
        help: text("instructions", `field.${f.key}`),
        required: f.required,
        sensitive: f.sensitive,
        digits: f.digits ? f.maxLength : undefined,
        options: hasOptions
          ? (f.options ?? []).map((value) => ({
              value,
              label: f.optionLabels === "literal" ? value : (text("labels", `option.${f.key}.${value}`) ?? value),
            }))
          : undefined,
        value: f.type === "multi_select" ? (Array.isArray(raw) ? (raw as string[]) : []) : (raw as AnswerValue | undefined),
        error: errorFor.get(f.key),
        uploadLater: f.type === "file",
      });
    }
    if (fields.length > 0) sections.push({ key: section.key, title: text("labels", `section.${section.key}`) ?? section.key, fields });
  }
  return sections;
}
