import { HEALTH_LATE_AFTER_HOURS } from "./config";
import type { JobStatusRow } from "./db";

export type JobsHealth = "ok" | "late" | "never_run";

/**
 * Whether the schedule is alive. A job is late when it has not finished successfully within its limit (three hours for
 * the hourly job, thirty-six for the daily one). A job that has never finished is reported separately, because that is
 * the normal state of a new deployment. Returns one word and no times, since the health address is public.
 */
export function jobsHealth(rows: JobStatusRow[], now: Date): JobsHealth {
  const byJob = new Map(rows.map((r) => [r.job, r]));
  let never = false;
  for (const job of ["hourly", "daily"] as const) {
    const ok = byJob.get(job)?.lastOkAt;
    if (!ok) { never = true; continue; }
    const age = now.getTime() - new Date(ok).getTime();
    if (!Number.isFinite(age) || age > HEALTH_LATE_AFTER_HOURS[job] * 3_600_000) return "late";
  }
  return never ? "never_run" : "ok";
}
