// The worker that Cloudflare runs (wrangler.jsonc "main"). It serves every page through the handler that OpenNext
// generates, and adds the scheduled handler that runs the jobs (docs/START-HERE.md, Part 5). Keep it small: the logic is
// in src/lib/jobs/scheduled.ts, where it is tested.
import handler from "./.open-next/worker.js";
import { runScheduled, type SchedulerEnv } from "./src/lib/jobs/scheduled";

type Ctx = { waitUntil(promise: Promise<unknown>): void };

const worker = {
  fetch: handler.fetch,

  async scheduled(controller: { cron: string }, env: SchedulerEnv, ctx: Ctx) {
    ctx.waitUntil(runScheduled(controller, env, (request) => handler.fetch(request, env, ctx)));
  },
};

export default worker;
