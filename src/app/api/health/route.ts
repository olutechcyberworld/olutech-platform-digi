import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicEnv } from "@/lib/env/public";
import { jobStatus } from "@/lib/jobs/db";
import { jobsHealth } from "@/lib/jobs/health";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Uptime check (Section 13). Calls a harmless database function, so a paused or unreachable
 * database shows up here. Returns no details, only ok or error.
 *
 * With ?check=jobs it also checks that the scheduled jobs are running (patch 0012): it answers 503 when the hourly job has
 * not finished successfully for three hours, or the daily job for thirty-six, and also before either has ever run.
 * Point the uptime monitor at the address with ?check=jobs once the schedule is deployed. Without it, a new deployment
 * that has not run its jobs yet still answers ok, so the plain address stays usable for the database check alone.
 */
export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  try {
    const env = getPublicEnv();
    const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.rpc("health_ping").abortSignal(AbortSignal.timeout(5000));
    if (error || !data) return NextResponse.json({ status: "error" }, { status: 503, headers });

    if (request.nextUrl.searchParams.get("check") === "jobs") {
      const jobs = jobsHealth(await jobStatus(createAdminClient()), new Date());
      return NextResponse.json({ status: jobs === "ok" ? "ok" : "error", jobs }, { status: jobs === "ok" ? 200 : 503, headers });
    }
    return NextResponse.json({ status: "ok" }, { headers });
  } catch {
    return NextResponse.json({ status: "error" }, { status: 503, headers });
  }
}
