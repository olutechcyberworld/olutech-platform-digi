import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

/** Thrown for any failed job database call. Carries the function name and the database's error code, never its message,
 * because a message can quote a customer's data. */
export class JobDbError extends Error {
  constructor(readonly fn: string, readonly code: string | null) {
    super(`Job database call failed: ${fn}${code ? ` (${code})` : ""}`);
    this.name = "JobDbError";
  }
}

async function call(admin: SupabaseClient, fn: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await admin.rpc(fn, args);
  if (error) throw new JobDbError(fn, error.code ?? null);
  return data;
}

const count = z.number().int().min(0);
const id = z.string().uuid();
const timestamp = z.string();

export async function expireUnpaid(admin: SupabaseClient, limit: number): Promise<number> {
  return count.parse(await call(admin, "job_expire_unpaid", { p_limit: limit }));
}
export async function expireUnderpaid(admin: SupabaseClient, limit: number): Promise<number> {
  return count.parse(await call(admin, "job_expire_underpaid", { p_limit: limit }));
}
export async function expireWaiting(admin: SupabaseClient, limit: number): Promise<number> {
  return count.parse(await call(admin, "job_expire_waiting", { p_limit: limit }));
}

const dueRow = z.object({ out_ticket_id: id, out_reference: z.string(), out_paths: z.array(z.string()) });
export type DueTicket = { ticketId: string; reference: string; paths: string[] };
export async function dueForPurge(admin: SupabaseClient, limit: number): Promise<DueTicket[]> {
  const rows = z.array(dueRow).parse((await call(admin, "job_due_for_purge", { p_limit: limit })) ?? []);
  return rows.map((r) => ({ ticketId: r.out_ticket_id, reference: r.out_reference, paths: r.out_paths }));
}

const purgeRow = z.object({ out_ticket_id: id, out_ok: z.boolean(), out_error: z.string().nullable() });
export type PurgeResult = { ticketId: string; ok: boolean; error: string | null };
export async function purgeTickets(admin: SupabaseClient, ids: string[]): Promise<PurgeResult[]> {
  const rows = z.array(purgeRow).parse((await call(admin, "job_purge_tickets", { p_ids: ids })) ?? []);
  return rows.map((r) => ({ ticketId: r.out_ticket_id, ok: r.out_ok, error: r.out_error }));
}

const reminderRow = z.object({
  out_reminder_id: id, out_kind: z.enum(["deletion_warning_1", "deletion_warning_2", "post_deletion_notice"]), out_reference: z.string(),
  out_is_test: z.boolean(), out_purge_due_at: timestamp.nullable(), out_email: z.string().min(3), out_language: z.string(), out_attempts: count,
});
export type DueReminder = { id: string; kind: "deletion_warning_1" | "deletion_warning_2" | "post_deletion_notice"; reference: string; isTest: boolean; purgeDueAt: string | null; email: string; language: string; attempts: number };
export async function claimReminders(admin: SupabaseClient, limit: number): Promise<DueReminder[]> {
  const rows = z.array(reminderRow).parse((await call(admin, "job_claim_reminders", { p_limit: limit })) ?? []);
  return rows.map((r) => ({ id: r.out_reminder_id, kind: r.out_kind, reference: r.out_reference, isTest: r.out_is_test, purgeDueAt: r.out_purge_due_at, email: r.out_email, language: r.out_language, attempts: r.out_attempts }));
}

export type ReminderOutcome = { id: string; ok: boolean; error?: string; retryable?: boolean };
const recorded = z.object({ sent: count, retry: count, failed: count });
export async function recordReminders(admin: SupabaseClient, results: ReminderOutcome[]): Promise<z.infer<typeof recorded>> {
  return recorded.parse(await call(admin, "job_record_reminders", { p_results: results }));
}

const orphanRow = z.object({ out_name: z.string() });
export async function orphanFiles(admin: SupabaseClient, olderThanHours: number, limit: number): Promise<string[]> {
  const rows = z.array(orphanRow).parse((await call(admin, "job_orphan_files", { p_older_than_hours: olderThanHours, p_limit: limit })) ?? []);
  return rows.map((r) => r.out_name);
}

export async function recordJobRun(admin: SupabaseClient, job: "hourly" | "daily", startedAt: Date, ok: boolean, summary: Record<string, unknown>): Promise<void> {
  await call(admin, "record_job_run", { p_job: job, p_started_at: startedAt.toISOString(), p_ok: ok, p_summary: summary });
}

const statusRow = z.object({ out_job: z.enum(["hourly", "daily"]), out_last_run_at: timestamp.nullable(), out_last_ok_at: timestamp.nullable() });
export type JobStatusRow = { job: "hourly" | "daily"; lastRunAt: string | null; lastOkAt: string | null };
export async function jobStatus(admin: SupabaseClient): Promise<JobStatusRow[]> {
  const rows = z.array(statusRow).parse((await call(admin, "job_status")) ?? []);
  return rows.map((r) => ({ job: r.out_job, lastRunAt: r.out_last_run_at, lastOkAt: r.out_last_ok_at }));
}
