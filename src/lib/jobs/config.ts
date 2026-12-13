import { z } from "zod";

/**
 * Limits for one run of the jobs. Cloudflare's free plan allows 50 subrequests (every database call, storage call and
 * email is one) and 10 ms of CPU per invocation, and the paid plan allows 10,000 subrequests (checked 11 December 2026 on
 * Cloudflare's limits page). A run therefore works in small batches and counts every call it makes. After moving to the
 * paid plan, raise JOBS_MAX_SUBREQUESTS and the batches grow with it.
 */
const schema = z.object({
  JOBS_SECRET: z.string().min(32).max(200),
  JOBS_MAX_SUBREQUESTS: z.coerce.number().int().min(12).max(9000).default(40),
});

export type JobsConfig = { secret: string; maxSubrequests: number };

export class JobsNotConfigured extends Error {
  constructor(readonly problems: string) {
    super(`Invalid or missing job settings: ${problems}. See .env.example.`);
    this.name = "JobsNotConfigured";
  }
}

/** A blank setting counts as not set, as for the email settings. Names the problem settings, never their values. */
export function parseJobsConfig(raw: Record<string, string | undefined>): JobsConfig {
  const cleaned: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(raw)) cleaned[key] = value === undefined || value.trim() === "" ? undefined : value.trim();
  const result = schema.safeParse(cleaned);
  if (!result.success) throw new JobsNotConfigured([...new Set(result.error.issues.map((i) => i.path.join(".") || "(root)"))].join(", "));
  return { secret: result.data.JOBS_SECRET, maxSubrequests: result.data.JOBS_MAX_SUBREQUESTS };
}

/** Rows handled per database step in one run. Database loops are cheap, so this is bounded by what is sensible, not by the plan. */
export const DB_BATCH = 20;
/** The most emails one run sends. Each is a subrequest, so the run's budget lowers this further. */
export const EMAIL_BATCH_MAX = 15;
/** Files deleted from storage per call (one call deletes many). */
export const STORAGE_CHUNK = 100;
/** Storage files that are not referenced by any document and are older than this are orphans. */
export const ORPHAN_MIN_AGE_HOURS = 24;
export const ORPHAN_BATCH = 100;

/** The health check calls a job late after this long without a successful run (twice the interval, and a margin). */
export const HEALTH_LATE_AFTER_HOURS = { hourly: 3, daily: 36 } as const;
