/**
 * The form definition stored in `service_versions.form_schema` (specification Section 8, block 2).
 * A service is data: this file defines what that data may contain and rejects definitions that cannot work, such as a
 * question that depends on a later question or on an option that does not exist.
 */
import { z } from "zod";

export type Scalar = string | number | boolean;
export type Condition =
  | { field: string; equals: Scalar }
  | { field: string; in: Scalar[] }
  | { field: string; includes: string }
  | { all: Condition[] }
  | { any: Condition[] };

const KEY = /^[a-z][a-z0-9_]{0,59}$/;
export const keySchema = z.string().regex(KEY, "keys use lower-case letters, digits and underscores");
const scalar = z.union([z.string(), z.number(), z.boolean()]);

export const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.union([
    z.object({ field: keySchema, equals: scalar }).strict(),
    z.object({ field: keySchema, in: z.array(scalar).min(1) }).strict(),
    z.object({ field: keySchema, includes: z.string().min(1) }).strict(),
    z.object({ all: z.array(conditionSchema).min(1) }).strict(),
    z.object({ any: z.array(conditionSchema).min(1) }).strict(),
  ]),
);

export const FIELD_TYPES = ["text", "long_text", "email", "phone", "date", "number", "select", "multi_select", "checkbox", "file"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

const fieldSchema = z
  .object({
    key: keySchema,
    type: z.enum(FIELD_TYPES),
    required: z.boolean().default(false),
    /** Sensitive answers are encrypted by the server before they reach the database (amendment A3). */
    sensitive: z.boolean().default(false),
    options: z.array(z.string().min(1).max(60)).optional(),
    /** "literal" shows the option text as it is, for proper nouns such as state names. */
    optionLabels: z.enum(["translated", "literal"]).default("translated"),
    minLength: z.number().int().min(0).optional(),
    maxLength: z.number().int().positive().optional(),
    /** Numbers only, for identifiers such as a NIN. */
    digits: z.boolean().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    integer: z.boolean().optional(),
    /** Date limits: YYYY-MM-DD, or the word "today". */
    minDate: z.string().optional(),
    maxDate: z.string().optional(),
    maxSelected: z.number().int().positive().optional(),
    /** File fields: the upload step enforces these; the file itself is a document, not an answer. */
    accept: z.array(z.string()).optional(),
    maxFiles: z.number().int().positive().max(10).optional(),
    maxBytes: z.number().int().positive().optional(),
    showIf: conditionSchema.optional(),
    /** Starting values for the form, first match wins. Never applied silently at validation. */
    defaults: z
      .array(z.object({ when: conditionSchema.optional(), value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]) }).strict())
      .optional(),
  })
  .strict();

const sectionSchema = z.object({ key: keySchema, showIf: conditionSchema.optional(), fields: z.array(fieldSchema).min(1) }).strict();

export type FormField = z.output<typeof fieldSchema>;
export type FormSection = z.output<typeof sectionSchema>;
export type FormSchema = { version: 1; sections: FormSection[] };

/** Every field key mentioned in a condition. */
export function conditionFields(c: Condition): string[] {
  if ("all" in c) return c.all.flatMap(conditionFields);
  if ("any" in c) return c.any.flatMap(conditionFields);
  return [c.field];
}

function conditionLeaves(c: Condition): Extract<Condition, { field: string }>[] {
  if ("all" in c) return c.all.flatMap(conditionLeaves);
  if ("any" in c) return c.any.flatMap(conditionLeaves);
  return [c];
}

export const formSchemaSchema = z
  .object({ version: z.literal(1), sections: z.array(sectionSchema).min(1) })
  .strict()
  .superRefine((form, ctx) => {
    const problem = (message: string) => ctx.addIssue({ code: "custom", message });
    const order = new Map<string, FormField>();
    const sectionKeys = new Set<string>();

    const checkCondition = (c: Condition, where: string) => {
      for (const leaf of conditionLeaves(c)) {
        const target = order.get(leaf.field);
        if (!target) {
          problem(`${where}: depends on "${leaf.field}", which does not appear earlier in the form`);
          continue;
        }
        const options = target.options ?? [];
        if ("includes" in leaf) {
          if (target.type !== "multi_select") problem(`${where}: "includes" needs a multi_select, but "${leaf.field}" is ${target.type}`);
          else if (!options.includes(leaf.includes)) problem(`${where}: "${leaf.includes}" is not an option of "${leaf.field}"`);
        } else if (target.type === "select") {
          const values = "equals" in leaf ? [leaf.equals] : leaf.in;
          for (const v of values) if (typeof v !== "string" || !options.includes(v)) problem(`${where}: ${String(v)} is not an option of "${leaf.field}"`);
        }
      }
    };

    for (const section of form.sections) {
      if (sectionKeys.has(section.key)) problem(`duplicate section key "${section.key}"`);
      sectionKeys.add(section.key);
      if (section.showIf) checkCondition(section.showIf, `section "${section.key}"`);

      for (const f of section.fields) {
        const where = `field "${f.key}"`;
        if (order.has(f.key)) problem(`duplicate field key "${f.key}"`);

        const hasOptions = f.type === "select" || f.type === "multi_select";
        if (hasOptions) {
          if (!f.options || f.options.length === 0) problem(`${where}: a ${f.type} needs options`);
          else if (new Set(f.options).size !== f.options.length) problem(`${where}: options must be unique`);
        } else if (f.options) problem(`${where}: only select and multi_select have options`);
        if (f.type !== "multi_select" && f.maxSelected !== undefined) problem(`${where}: maxSelected is for multi_select only`);
        if (f.type !== "number" && (f.min !== undefined || f.max !== undefined || f.integer !== undefined)) problem(`${where}: min, max and integer are for number only`);
        if (f.type !== "date" && (f.minDate !== undefined || f.maxDate !== undefined)) problem(`${where}: minDate and maxDate are for date only`);
        if (f.type !== "text" && f.type !== "long_text" && (f.minLength !== undefined || f.maxLength !== undefined)) problem(`${where}: lengths are for text fields only`);
        if (f.type !== "file" && (f.accept || f.maxFiles || f.maxBytes)) problem(`${where}: accept, maxFiles and maxBytes are for file fields only`);
        if (f.min !== undefined && f.max !== undefined && f.min > f.max) problem(`${where}: min is above max`);
        if (f.minLength !== undefined && f.maxLength !== undefined && f.minLength > f.maxLength) problem(`${where}: minLength is above maxLength`);
        for (const d of [f.minDate, f.maxDate]) {
          if (d !== undefined && d !== "today" && !/^\d{4}-\d{2}-\d{2}$/.test(d)) problem(`${where}: dates are YYYY-MM-DD or "today"`);
        }

        if (f.showIf) checkCondition(f.showIf, where);
        for (const d of f.defaults ?? []) {
          if (d.when) checkCondition(d.when, `${where} default`);
          const ok =
            f.type === "select" ? typeof d.value === "string" && (f.options ?? []).includes(d.value)
            : f.type === "multi_select" ? Array.isArray(d.value) && d.value.every((v) => (f.options ?? []).includes(v))
            : f.type === "checkbox" ? typeof d.value === "boolean"
            : f.type === "number" ? typeof d.value === "number"
            : f.type === "text" || f.type === "long_text" ? typeof d.value === "string"
            : false;
          if (!ok) problem(`${where}: a default value does not suit a ${f.type} field`);
        }
        order.set(f.key, f);
      }
    }
  });

export function parseFormSchema(input: unknown): FormSchema {
  const result = formSchemaSchema.safeParse(input);
  if (!result.success) {
    throw new Error(`Invalid form definition: ${result.error.issues.map((i) => i.message).join("; ")}`);
  }
  return result.data as FormSchema;
}

export function allFields(form: FormSchema): FormField[] {
  return form.sections.flatMap((s) => s.fields);
}
