import { z } from "zod";

/**
 * The step library (specification Section 8). Every service workflow is assembled from these. A step that is in the library
 * but not built yet is refused when a definition is read, so a service cannot be published with a stage nothing can run.
 */
export const STEP_TYPES = [
  "collect_details", "upload_documents", "confirm_payment", "operator_task", "review", "deliver", "request_correction",
  "collect_one_time_secret", "awaiting_customer_action", "decision", "hold_and_refer", "approve_before_submit",
  "delivery_confirmation", "revision_loop",
] as const;
export type StepType = (typeof STEP_TYPES)[number];

/** Steps the platform can run today. Details are collected by the request form and files by the upload screens, before any stage. */
export const BUILT_STEPS = ["confirm_payment", "operator_task", "awaiting_customer_action", "revision_loop", "delivery_confirmation"] as const satisfies readonly StepType[];

const stageId = z.string().regex(/^[a-z][a-z0-9_]{1,30}$/, "stage ids use lower-case letters, digits and underscores");

const stageSchema = z
  .object({
    id: stageId,
    step: z.enum(STEP_TYPES),
    title: z.string().min(1).max(80),
    /** Who does an operator task. */
    role: z.literal("operator").optional(),
    /** Working days from payment confirmation to the first delivery (Monday to Friday, Nigerian time; public holidays are not counted out). */
    turnaroundWorkingDays: z.number().int().min(1).max(30).optional(),
    turnaroundHours: z.number().int().min(1).max(720).optional(),
    expressHours: z.number().int().min(1).max(23).optional(),
    /** How long the customer has before their files are deleted: the service version's grace period, or a number of days. */
    timeoutDays: z.union([z.literal("grace"), z.number().int().min(1).max(30)]).optional(),
    /** Revisions included in the price: the pricing rules' number, or a fixed number. */
    includedRevisions: z.union([z.literal("pricing"), z.number().int().min(0).max(10)]).optional(),
    next: stageId.optional(),
    /** Customer-driven branches: event name to stage id. */
    on: z.record(z.string().regex(/^[a-z_]+$/), stageId).optional(),
  })
  .strict();

export type Stage = z.output<typeof stageSchema>;
export type Workflow = { version: 1; stages: Stage[] };

export class WorkflowError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid workflow: ${problems.join("; ")}`);
    this.name = "WorkflowError";
  }
}

const shape = z.object({ version: z.literal(1), stages: z.array(stageSchema).min(1).max(20) }).strict();

/** Rules for what each step needs and must not have. */
function stepProblems(s: Stage): string[] {
  const p: string[] = [];
  const need = (cond: unknown, what: string) => { if (!cond) p.push(`stage "${s.id}" (${s.step}) needs ${what}`); };
  const forbid = (cond: unknown, what: string) => { if (cond) p.push(`stage "${s.id}" (${s.step}) must not have ${what}`); };
  switch (s.step) {
    case "confirm_payment":
      need(s.next, "next"); forbid(s.on, "on"); forbid(s.role, "role"); forbid(s.turnaroundWorkingDays, "turnaroundWorkingDays");
      forbid(s.timeoutDays, "timeoutDays"); forbid(s.includedRevisions, "includedRevisions");
      break;
    case "operator_task":
      need(s.role, "role"); need(s.turnaroundWorkingDays, "turnaroundWorkingDays"); need(s.next, "next");
      forbid(s.on, "on"); forbid(s.timeoutDays, "timeoutDays"); forbid(s.includedRevisions, "includedRevisions");
      break;
    case "awaiting_customer_action":
      need(s.timeoutDays, "timeoutDays"); need(s.on && s.on.confirm, "an on.confirm branch");
      forbid(s.next, "next"); forbid(s.role, "role"); forbid(s.turnaroundWorkingDays, "turnaroundWorkingDays"); forbid(s.includedRevisions, "includedRevisions");
      for (const event of Object.keys(s.on ?? {})) if (!["confirm", "revision"].includes(event)) p.push(`stage "${s.id}" has an unknown branch "${event}" (known: confirm, revision)`);
      break;
    case "revision_loop":
      need(s.next, "next"); need(s.includedRevisions !== undefined, "includedRevisions");
      forbid(s.on, "on"); forbid(s.role, "role"); forbid(s.turnaroundWorkingDays, "turnaroundWorkingDays"); forbid(s.timeoutDays, "timeoutDays");
      break;
    case "delivery_confirmation":
      forbid(s.next, "next"); forbid(s.on, "on"); forbid(s.role, "role"); forbid(s.turnaroundWorkingDays, "turnaroundWorkingDays");
      forbid(s.timeoutDays, "timeoutDays"); forbid(s.includedRevisions, "includedRevisions");
      break;
    default:
      p.push(`stage "${s.id}" uses the step "${s.step}", which is in the step library but not built yet`);
  }
  return p;
}

const targets = (s: Stage) => [...(s.next ? [s.next] : []), ...Object.values(s.on ?? {})];

/** Reads and checks a workflow definition. Throws a WorkflowError listing every problem in plain words. */
export function parseWorkflow(input: unknown): Workflow {
  const parsed = shape.safeParse(input);
  if (!parsed.success) throw new WorkflowError(parsed.error.issues.map((i) => `${i.path.join(".") || "workflow"}: ${i.message}`));
  const wf: Workflow = parsed.data;
  const problems: string[] = [];

  const ids = wf.stages.map((s) => s.id);
  for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) problems.push(`stage id "${id}" is used twice`);
  for (const s of wf.stages) {
    problems.push(...stepProblems(s));
    if (s.next && s.on) problems.push(`stage "${s.id}" has both next and on`);
    for (const t of targets(s)) if (!ids.includes(t)) problems.push(`stage "${s.id}" leads to "${t}", which does not exist`);
    if (targets(s).includes(s.id)) problems.push(`stage "${s.id}" leads to itself`);
  }
  if (!wf.stages.some((s) => targets(s).length === 0)) problems.push("there is no final stage (a stage with no next and no branches)");

  // Every stage must be reachable from the first, or part of the definition is dead.
  const seen = new Set<string>([ids[0]]);
  const queue = [ids[0]];
  while (queue.length) {
    const current = queue.shift();
    const s = wf.stages.find((x) => x.id === current);
    for (const t of s ? targets(s) : []) if (!seen.has(t) && ids.includes(t)) { seen.add(t); queue.push(t); }
  }
  for (const id of ids) if (!seen.has(id)) problems.push(`stage "${id}" can never be reached from "${ids[0]}"`);

  if (problems.length > 0) throw new WorkflowError(problems);
  return wf;
}

export function stageById(wf: Workflow, id: string | null | undefined): Stage | undefined {
  return wf.stages.find((s) => s.id === id);
}

/** The stage a ticket moves to, or null when the stage is final or the event is not one it offers. */
export function nextStage(wf: Workflow, from: string, event?: string): string | null {
  const s = stageById(wf, from);
  if (!s) return null;
  if (event !== undefined) return s.on?.[event] ?? null;
  return s.next ?? null;
}

const WEEKDAY = new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Lagos", weekday: "short" });
/** 0 is Sunday and 6 is Saturday, in Nigerian time. */
export function lagosWeekday(date: Date): number {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(WEEKDAY.format(date));
}

/**
 * Moves forward by working days, keeping the time of day: Monday to Friday count, Saturday and Sunday do not. Nigeria has
 * no daylight saving, so a day is always 24 hours. Public holidays are not counted out, so a due time can be a little optimistic.
 */
export function addWorkingDays(from: Date, days: number): Date {
  if (!Number.isInteger(days) || days < 0) throw new Error("Working days must be a whole number of 0 or more.");
  let t = from.getTime();
  let left = days;
  while (left > 0) {
    t += 86_400_000;
    const wd = lagosWeekday(new Date(t));
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return new Date(t);
}

/** When the first delivery is due, counted from payment confirmation, or null if the workflow promises no turnaround. */
export function turnaroundDue(wf: Workflow, confirmedAt: Date, express = false): Date | null {
  const task = wf.stages.find((s) => s.step === "operator_task" && s.turnaroundWorkingDays);
  // The cafe runs every day: standard delivery is 24 clock hours unless a stage sets its own number (A28).
  return task ? new Date(confirmedAt.getTime() + ((express ? task.expressHours : undefined) ?? task.turnaroundHours ?? 24) * 3_600_000) : null;
}
