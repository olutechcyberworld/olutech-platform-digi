import { NextResponse, type NextRequest } from "next/server";
import { getEmailProvider } from "@/lib/email";
import { createLogProvider } from "@/lib/email/log";
import { createSupabaseStorage } from "@/lib/files/storage";
import { getPublicEnv } from "@/lib/env/public";
import { createAdminClient } from "@/lib/supabase/admin";
import { bearerToken, secretMatches } from "@/lib/jobs/auth";
import { SubrequestBudget } from "@/lib/jobs/budget";
import { JobsNotConfigured, parseJobsConfig } from "@/lib/jobs/config";
import { runDaily, runHourly } from "@/lib/jobs/run";
import { isJobName } from "@/lib/jobs/schedule";

// Always runs fresh: a job result is never cached.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Runs one scheduled job. Called only by the Cloudflare worker's scheduled handler (custom-worker.ts), or by the owner
 * from a terminal to test (docs/START-HERE.md, Part 4f). Nothing runs without the secret. The reply holds counts only.
 */
export async function POST(request: NextRequest) {
  let config;
  try {
    config = parseJobsConfig({ JOBS_SECRET: process.env.JOBS_SECRET, JOBS_MAX_SUBREQUESTS: process.env.JOBS_MAX_SUBREQUESTS });
  } catch (error) {
    // Names the setting, never its value.
    console.error("jobs: not configured", error instanceof JobsNotConfigured ? error.problems : "unknown");
    return NextResponse.json({ status: "not_configured" }, { status: 503, headers: NO_STORE });
  }

  if (!(await secretMatches(bearerToken(request.headers.get("authorization")), config.secret))) {
    return NextResponse.json({ status: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const job = request.nextUrl.searchParams.get("job");
  if (!isJobName(job)) return NextResponse.json({ status: "unknown_job" }, { status: 400, headers: NO_STORE });

  try {
    const admin = createAdminClient();
    const deps = {
      admin,
      storage: createSupabaseStorage(admin),
      email: getEmailProvider,
      testEmail: createLogProvider(),
      siteUrl: getPublicEnv().NEXT_PUBLIC_SITE_URL,
      budget: new SubrequestBudget(config.maxSubrequests),
    };
    const summary = job === "hourly" ? await runHourly(deps) : await runDaily(deps);
    return NextResponse.json(summary, { status: summary.ok ? 200 : 500, headers: NO_STORE });
  } catch (error) {
    console.error("jobs: run failed", { job, kind: error instanceof Error ? error.name : "Error" });
    return NextResponse.json({ status: "error" }, { status: 500, headers: NO_STORE });
  }
}

// Only POST starts a run.
export async function GET() {
  return NextResponse.json({ status: "method_not_allowed" }, { status: 405, headers: { ...NO_STORE, Allow: "POST" } });
}
