/**
 * Checking a customer's answers against a form definition. Runs on the server, because the browser is never trusted.
 * Questions that are hidden by the customer's earlier answers are dropped, so stale answers cannot slip through.
 */
import type { Condition, FormField, FormSchema } from "./form-schema";

export type AnswerValue = string | number | boolean | string[];
export type Answers = Record<string, AnswerValue>;

export type AnswerErrorCode =
  | "required" | "wrong_type" | "too_short" | "too_long" | "invalid_characters" | "invalid_email" | "invalid_phone"
  | "invalid_date" | "out_of_range" | "not_integer" | "invalid_option" | "too_many_selected" | "under_age";
export type AnswerError = { field: string; code: AnswerErrorCode };

export type ProcessedForm = {
  /** Every field in order with whether it is shown for these answers. */
  fields: { key: string; section: string; visible: boolean }[];
  /** Cleaned answers: visible fields only, trimmed and normalised, empty optional answers left out. */
  answers: Answers;
  errors: AnswerError[];
  /** Keys that were sent but are not asked for these answers. */
  ignored: string[];
};

export function evaluateCondition(c: Condition, answers: Answers): boolean {
  if ("all" in c) return c.all.every((x) => evaluateCondition(x, answers));
  if ("any" in c) return c.any.some((x) => evaluateCondition(x, answers));
  const value = answers[c.field];
  if ("equals" in c) return value === c.equals;
  if ("in" in c) return value !== undefined && !Array.isArray(value) && c.in.includes(value);
  return Array.isArray(value) && value.includes(c.includes);
}

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const DEFAULT_MAX = { text: 200, long_text: 4000 } as const;
const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);
const length = (s: string) => [...s].length;

/**
 * Nigerian numbers may be typed as 0803 123 4567 or +234 803 123 4567; both become +2348031234567.
 * Other international numbers must start with a plus sign.
 */
export function normalisePhone(input: string): string | null {
  const cleaned = input.replace(/[\s\-().]/g, "");
  if (/^0\d{10}$/.test(cleaned)) return `+234${cleaned.slice(1)}`;
  if (/^234\d{10}$/.test(cleaned)) return `+${cleaned}`;
  if (/^\+[1-9]\d{6,14}$/.test(cleaned)) return cleaned;
  return null;
}

function realDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

type Checked = { ok: true; value: AnswerValue } | { ok: false; code: AnswerErrorCode };
const fail = (code: AnswerErrorCode): Checked => ({ ok: false, code });

function checkValue(f: FormField, raw: unknown, now: Date): Checked {
  switch (f.type) {
    case "text":
    case "long_text": {
      if (typeof raw !== "string") return fail("wrong_type");
      const value = raw.normalize("NFC").trim();
      if (CONTROL.test(value) || (f.type === "text" && /[\r\n]/.test(value))) return fail("invalid_characters");
      if (f.digits && !/^[0-9]*$/.test(value)) return fail("invalid_characters");
      const n = length(value);
      if (n < (f.minLength ?? 0)) return fail("too_short");
      if (n > (f.maxLength ?? DEFAULT_MAX[f.type])) return fail("too_long");
      return { ok: true, value };
    }
    case "email": {
      if (typeof raw !== "string") return fail("wrong_type");
      const value = raw.trim().toLowerCase();
      return value.length <= 254 && /^[^\s@,;<>()"'\\]+@[^\s@,;<>()"'\\]+\.[^\s@,;<>()"'\\]+$/.test(value) ? { ok: true, value } : fail("invalid_email");
    }
    case "phone": {
      if (typeof raw !== "string") return fail("wrong_type");
      const value = normalisePhone(raw.trim());
      return value ? { ok: true, value } : fail("invalid_phone");
    }
    case "date": {
      if (typeof raw !== "string") return fail("wrong_type");
      const value = raw.trim();
      if (!realDate(value)) return fail("invalid_date");
      const today = now.toISOString().slice(0, 10);
      const lo = f.minDate === "today" ? today : f.minDate;
      const hi = f.maxDate === "today" ? today : f.maxDate;
      if ((lo && value < lo) || (hi && value > hi)) return fail("out_of_range");
      return { ok: true, value };
    }
    case "number": {
      if (typeof raw !== "number" || !Number.isFinite(raw)) return fail("wrong_type");
      if (f.integer && !Number.isInteger(raw)) return fail("not_integer");
      if ((f.min !== undefined && raw < f.min) || (f.max !== undefined && raw > f.max)) return fail("out_of_range");
      return { ok: true, value: raw };
    }
    case "select":
      if (typeof raw !== "string") return fail("wrong_type");
      return (f.options ?? []).includes(raw) ? { ok: true, value: raw } : fail("invalid_option");
    case "multi_select": {
      if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string")) return fail("wrong_type");
      const values = [...new Set(raw as string[])];
      if (values.some((v) => !(f.options ?? []).includes(v))) return fail("invalid_option");
      if (f.maxSelected !== undefined && values.length > f.maxSelected) return fail("too_many_selected");
      return { ok: true, value: values };
    }
    case "checkbox":
      return typeof raw === "boolean" ? { ok: true, value: raw } : fail("wrong_type");
    case "file":
      return fail("wrong_type"); // never reached: files are handled by the upload step
  }
}

/** True when the person born on this date (YYYY-MM-DD) has had an 18th birthday. */
export function isAdult(born: string, now: Date): boolean {
  const limit = new Date(Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate()));
  return born <= limit.toISOString().slice(0, 10);
}

export function processAnswers(form: FormSchema, raw: Record<string, unknown>, now: Date = new Date()): ProcessedForm {
  const answers: Answers = {};
  const errors: AnswerError[] = [];
  const fields: ProcessedForm["fields"] = [];
  const asked = new Set<string>();

  for (const section of form.sections) {
    const sectionShown = !section.showIf || evaluateCondition(section.showIf, answers);
    for (const f of section.fields) {
      const visible = sectionShown && (!f.showIf || evaluateCondition(f.showIf, answers));
      fields.push({ key: f.key, section: section.key, visible });
      if (!visible || f.type === "file") continue;
      asked.add(f.key);

      const value = raw[f.key];
      if (f.type === "checkbox") {
        const given = value === undefined || value === null ? false : value;
        const checked = checkValue(f, given, now);
        if (!checked.ok) errors.push({ field: f.key, code: checked.code });
        else if (f.required && checked.value !== true) errors.push({ field: f.key, code: "required" });
        else answers[f.key] = checked.value;
        continue;
      }
      if (isEmpty(value)) {
        if (f.required) errors.push({ field: f.key, code: "required" });
        continue;
      }
      const checked = checkValue(f, value, now);
      // Requests from under-18s are refused until parental consent is built. NERD stays closed to them.
      if (checked.ok && f.key === "date_of_birth" && !isAdult(String(checked.value), now)) errors.push({ field: f.key, code: "under_age" });
      else if (checked.ok) answers[f.key] = checked.value;
      else errors.push({ field: f.key, code: checked.code });
    }
  }

  const ignored = Object.keys(raw).filter((k) => !asked.has(k));
  return { fields, answers, errors, ignored };
}

export type ValidationResult = { ok: true; answers: Answers; ignored: string[] } | { ok: false; errors: AnswerError[] };

export function validateAnswers(form: FormSchema, raw: Record<string, unknown>, now: Date = new Date()): ValidationResult {
  const p = processAnswers(form, raw, now);
  return p.errors.length === 0 ? { ok: true, answers: p.answers, ignored: p.ignored } : { ok: false, errors: p.errors };
}

/** The value a field starts with in the form: the first default whose condition holds. Only for pre-filling the screen. */
export function initialValue(f: FormField, answers: Answers): AnswerValue | undefined {
  for (const d of f.defaults ?? []) {
    if (!d.when || evaluateCondition(d.when, answers)) return d.value;
  }
  return undefined;
}

/** Splits cleaned answers into those stored as ordinary data and those that must be encrypted first. */
export function splitSensitive(form: FormSchema, answers: Answers): { plain: Answers; sensitive: Answers } {
  const sensitiveKeys = new Set(form.sections.flatMap((s) => s.fields.filter((f) => f.sensitive).map((f) => f.key)));
  const plain: Answers = {};
  const sensitive: Answers = {};
  for (const [key, value] of Object.entries(answers)) (sensitiveKeys.has(key) ? sensitive : plain)[key] = value;
  return { plain, sensitive };
}
