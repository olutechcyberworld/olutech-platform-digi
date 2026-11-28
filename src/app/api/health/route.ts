import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getPublicEnv } from "@/lib/env/public";

/**
 * Uptime check (Section 13). Calls a harmless database function, so a paused or unreachable
 * database shows up here. Returns no details, only ok or error.
 */
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    const env = getPublicEnv();
    const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase.rpc("health_ping").abortSignal(AbortSignal.timeout(5000));
    if (error || !data) return NextResponse.json({ status: "error" }, { status: 503, headers });
    return NextResponse.json({ status: "ok" }, { headers });
  } catch {
    return NextResponse.json({ status: "error" }, { status: 503, headers });
  }
}
