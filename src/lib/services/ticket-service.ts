import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { parseWorkflow, type Workflow } from "@/lib/workflow/definition";
import { evaluateCondition, type Answers, type AnswerValue } from "./answers";
import { parseFormSchema, type FormSchema } from "./form-schema";

export type FileQuestion = { key: string; label: string; required: boolean; accept: string[]; maxFiles: number; maxBytes: number };

export const DEFAULT_MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/**
 * The file questions this customer was actually asked: those whose section and question conditions hold for their answers.
 * A required file question is only required when it is shown.
 */
export function fileQuestions(form: FormSchema, answers: Answers, labels: Record<string, string>): FileQuestion[] {
  const out: FileQuestion[] = [];
  for (const section of form.sections) {
    if (section.showIf && !evaluateCondition(section.showIf, answers)) continue;
    for (const f of section.fields) {
      if (f.type !== "file") continue;
      if (f.showIf && !evaluateCondition(f.showIf, answers)) continue;
      out.push({
        key: f.key,
        label: labels[`field.${f.key}`] ?? f.key,
        required: f.required,
        accept: f.accept ?? [],
        maxFiles: f.maxFiles ?? 1,
        maxBytes: f.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES,
      });
    }
  }
  return out;
}

export type TicketService = {
  form: FormSchema;
  /** Null for a version whose workflow has not been set yet; nothing is promised about timing then. */
  workflow: Workflow | null;
  graceDays: number;
  labels: Record<string, string>;
  plainAnswers: Answers;
};

const row = z.object({
  form_schema: z.unknown(),
  workflow: z.unknown(),
  grace_days: z.number().int(),
  service_translations: z.array(z.object({ language: z.string(), labels: z.record(z.string(), z.string()).nullable() })),
});

/**
 * Server code only: pass the admin client, and only after row-level security has shown that the ticket is the caller's.
 * Reads the form, workflow and English labels of the ticket's pinned version, and the customer's plain (non-sensitive) answers.
 */
export async function loadTicketService(admin: SupabaseClient, ticketId: string, versionId: string): Promise<TicketService> {
  const { data, error } = await admin
    .from("service_versions")
    .select("form_schema, workflow, grace_days, service_translations(language, labels)")
    .eq("id", versionId)
    .maybeSingle();
  if (error || !data) throw new Error("Could not load the service.");
  const v = row.parse(data);

  const { data: answerRows, error: answerError } = await admin.from("ticket_answers").select("field_key, value").eq("ticket_id", ticketId).eq("is_sensitive", false);
  if (answerError) throw new Error("Could not load the answers.");
  const plainAnswers: Answers = {};
  for (const a of answerRows ?? []) if (a.value !== null && a.value !== undefined) plainAnswers[String(a.field_key)] = a.value as AnswerValue;

  const workflow = v.workflow && typeof v.workflow === "object" && Array.isArray((v.workflow as { stages?: unknown }).stages) ? parseWorkflow(v.workflow) : null;
  return {
    form: parseFormSchema(v.form_schema),
    workflow,
    graceDays: v.grace_days,
    labels: v.service_translations.find((t) => t.language === "en")?.labels ?? {},
    plainAnswers,
  };
}
