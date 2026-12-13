import { jobForCron } from "./schedule";

/**
 * What the Cloudflare worker does when a cron trigger fires. It does not run the jobs itself: it makes an ordinary
 * request to the application's own job route through the same handler that serves every page, so the jobs see exactly
 * the same settings and code as the rest of the site. The route checks the secret, so nothing else can start a run.
 * The host name below is never contacted; the handler is called directly and only the path matters.
 */
const INTERNAL_ORIGIN = "https://jobs.internal";

export type SchedulerEnv = { JOBS_SECRET?: string };

export async function runScheduled(controller: { cron: string }, env: SchedulerEnv, handle: (request: Request) => Promise<Response>): Promise<void> {
  const job = jobForCron(controller.cron);
  if (!job) throw new Error("Scheduled run for an unknown cron expression. Check wrangler.jsonc against src/lib/jobs/schedule.ts.");
  const secret = env.JOBS_SECRET?.trim();
  if (!secret) throw new Error("JOBS_SECRET is not set for the worker. Run: npx wrangler secret put JOBS_SECRET");

  const response = await handle(new Request(`${INTERNAL_ORIGIN}/api/jobs/run?job=${job}`, { method: "POST", headers: { Authorization: `Bearer ${secret}` } }));
  // A failure is thrown so that Cloudflare records the invocation as failed, where the owner can see it.
  if (!response.ok) throw new Error(`The ${job} job failed with status ${response.status}.`);
}
