import type { SupabaseClient } from "@supabase/supabase-js";
import type { EmailProvider } from "@/lib/email/types";
import type { FileStorage } from "@/lib/files/storage";
import type { SubrequestBudget } from "./budget";
import { DB_BATCH, EMAIL_BATCH_MAX, ORPHAN_BATCH, ORPHAN_MIN_AGE_HOURS, STORAGE_CHUNK } from "./config";
import {
  claimReminders, dueForPurge, expireUnderpaid, expireUnpaid, expireWaiting, orphanFiles, purgeTickets, recordJobRun, recordReminders,
  type ReminderOutcome,
} from "./db";
import { composeReminderEmail } from "./reminder-email";
import type { JobName } from "./schedule";

export type JobDeps = {
  admin: SupabaseClient;
  storage: FileStorage;
  /** Made only when a real email is about to be sent, so a missing email setting stops the reminders and nothing else. */
  email: () => EmailProvider;
  /** For tickets flagged as tests: sends nothing anywhere, so a test never emails a real address. */
  testEmail: EmailProvider;
  siteUrl: string;
  budget: SubrequestBudget;
  now?: () => Date;
};

/** Counts and step names only. Never a reference, an address, a name or a file path. */
export type JobSummary = {
  job: JobName;
  ok: boolean;
  steps: Record<string, number | string>;
  errors: string[];
  subrequests: number;
};

/** The last call of every run writes the log entry, so this many calls are always kept back for it. */
const RESERVED = 1;

type Run = { steps: Record<string, number | string>; errors: string[] };

async function step(run: Run, name: string, budget: SubrequestBudget, needs: number, fn: () => Promise<void>): Promise<void> {
  if (!budget.can(needs + RESERVED)) { run.steps[`${name}Skipped`] = "budget"; return; }
  try {
    await fn();
  } catch (error) {
    // Only the kind of failure is kept: a database or storage message can quote a customer's data.
    run.errors.push(name);
    const code = error instanceof Error ? error.name : "Error";
    run.steps[`${name}Failed`] = code;
    console.error("job step failed", { step: name, kind: code, code: (error as { code?: string | null }).code ?? null });
  }
}

/** Removes files in chunks. Returns the paths that were removed; a failed chunk leaves its paths out. */
async function removeFiles(deps: JobDeps, paths: string[]): Promise<Set<string>> {
  const removed = new Set<string>();
  for (let i = 0; i < paths.length; i += STORAGE_CHUNK) {
    const chunk = paths.slice(i, i + STORAGE_CHUNK);
    if (!deps.budget.take(1)) break;
    try {
      await deps.storage.remove(chunk);
      for (const p of chunk) removed.add(p);
    } catch {
      // This chunk's tickets are retried in the next run; the others carry on.
    }
  }
  return removed;
}

/**
 * The hourly job. Order matters: tickets are expired first, so that what has just expired and is due for purge is
 * purged in the same run when its date allows; files are deleted before the database purge, never after; and the
 * reminders come last, so the after-deletion notice of a ticket purged a moment ago goes out in the same run.
 */
export async function runHourly(deps: JobDeps, startedAt: Date = (deps.now ?? (() => new Date()))()): Promise<JobSummary> {
  const run: Run = { steps: {}, errors: [] };
  const { admin, budget } = deps;

  await step(run, "expiredUnpaid", budget, 1, async () => { budget.take(1); run.steps.expiredUnpaid = await expireUnpaid(admin, DB_BATCH); });
  await step(run, "expiredUnderpaid", budget, 1, async () => { budget.take(1); run.steps.expiredUnderpaid = await expireUnderpaid(admin, DB_BATCH); });
  await step(run, "closedWaiting", budget, 1, async () => { budget.take(1); run.steps.closedWaiting = await expireWaiting(admin, DB_BATCH); });

  await step(run, "purge", budget, 3, async () => {
    budget.take(1);
    const due = await dueForPurge(admin, DB_BATCH);
    run.steps.purgeDue = due.length;
    if (due.length === 0) return;

    // Files first. A ticket is purged only if every one of its files was deleted, so personal data is never
    // deleted while a copy of its documents is left behind.
    const removed = await removeFiles(deps, [...new Set(due.flatMap((d) => d.paths))]);
    const ready = due.filter((d) => d.paths.every((p) => removed.has(p)));
    run.steps.purgeWaitingOnFiles = due.length - ready.length;
    if (ready.length === 0) return;

    if (!budget.take(1)) { run.steps.purgeSkipped = "budget"; return; }
    const results = await purgeTickets(admin, ready.map((d) => d.ticketId));
    run.steps.purged = results.filter((r) => r.ok).length;
    run.steps.purgeFailed = results.filter((r) => !r.ok).length;
  });

  await step(run, "reminders", budget, 3, async () => {
    // One call to claim, one to record, and one per real email. Test tickets use the log provider and make no call.
    budget.take(1);
    const room = Math.max(0, Math.min(EMAIL_BATCH_MAX, budget.remaining - RESERVED - 1));
    const rows = await claimReminders(admin, EMAIL_BATCH_MAX);
    run.steps.remindersDue = rows.length;
    const outcomes: ReminderOutcome[] = [];
    let real = 0;
    let emailSettingsWrong = false;
    for (const row of rows) {
      if (!row.purgeDueAt) { outcomes.push({ id: row.id, ok: false, error: "no_date", retryable: false }); continue; }
      if (!row.isTest) {
        if (real >= room || !budget.take(1)) continue; // left for the next run, which claims it again
        real += 1;
      }
      let provider: EmailProvider;
      try {
        provider = row.isTest ? deps.testEmail : deps.email();
      } catch {
        // The email settings are wrong: nothing more can be sent. What was already sent is still recorded below.
        emailSettingsWrong = true;
        break;
      }
      const message = composeReminderEmail(row.kind, { reference: row.reference, date: new Date(row.purgeDueAt), siteUrl: deps.siteUrl });
      let result;
      try {
        result = await provider.send({
          to: row.email, subject: message.subject, text: message.text, html: message.html,
          idempotencyKey: `reminder-${row.id}`, tags: { kind: "reminder" },
        });
      } catch {
        result = { ok: false as const, retryable: true, error: "send_exception" };
      }
      outcomes.push(result.ok ? { id: row.id, ok: true } : { id: row.id, ok: false, error: result.error, retryable: result.retryable });
    }
    if (outcomes.length > 0) {
      budget.force(1);
      const recorded = await recordReminders(admin, outcomes);
      run.steps.remindersSent = recorded.sent;
      run.steps.remindersRetry = recorded.retry;
      run.steps.remindersFailed = recorded.failed;
    }
    if (emailSettingsWrong) throw new Error("EmailNotConfigured");
  });

  return finish(deps, "hourly", startedAt, run);
}

/** The daily job: files that no document points to are deleted from storage. */
export async function runDaily(deps: JobDeps, startedAt: Date = (deps.now ?? (() => new Date()))()): Promise<JobSummary> {
  const run: Run = { steps: {}, errors: [] };
  const { admin, budget } = deps;

  await step(run, "orphans", budget, 2, async () => {
    budget.take(1);
    const names = await orphanFiles(admin, ORPHAN_MIN_AGE_HOURS, ORPHAN_BATCH);
    run.steps.orphansFound = names.length;
    if (names.length === 0) return;
    const removed = await removeFiles(deps, names);
    run.steps.orphansRemoved = removed.size;
    if (removed.size < names.length) throw new Error("OrphanRemovalIncomplete");
  });

  return finish(deps, "daily", startedAt, run);
}

async function finish(deps: JobDeps, job: JobName, startedAt: Date, run: Run): Promise<JobSummary> {
  deps.budget.force(1);
  const ok = run.errors.length === 0;
  const summary: JobSummary = { job, ok, steps: run.steps, errors: run.errors, subrequests: deps.budget.spent };
  try {
    await recordJobRun(deps.admin, job, startedAt, ok, { steps: run.steps, errors: run.errors, subrequests: summary.subrequests });
  } catch {
    // If the log entry cannot be written the run is reported as failed, so the schedule shows an error.
    return { ...summary, ok: false, errors: [...run.errors, "log"] };
  }
  return summary;
}
