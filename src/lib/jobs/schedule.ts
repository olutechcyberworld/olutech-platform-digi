/**
 * The two schedules (patch 0012). Cloudflare gives a cron expression to the worker exactly as written in wrangler.jsonc,
 * and the worker must match it character for character, so both places use these constants and a test compares them.
 * Times are UTC. The free plan allows five cron triggers for the whole account, and this uses two.
 */
export const CRON_HOURLY = "0 * * * *";
/** 02:30 UTC is 03:30 in Nigeria, the quietest hour of the day. */
export const CRON_DAILY = "30 2 * * *";

export type JobName = "hourly" | "daily";

export function jobForCron(cron: string): JobName | null {
  if (cron === CRON_HOURLY) return "hourly";
  if (cron === CRON_DAILY) return "daily";
  return null;
}

export function isJobName(value: string | null): value is JobName {
  return value === "hourly" || value === "daily";
}
