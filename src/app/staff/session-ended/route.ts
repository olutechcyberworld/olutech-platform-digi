import { NextResponse, type NextRequest } from "next/server";
import { endedReason, endStaffSession } from "@/lib/staff/session";
import { createRouteClient } from "@/lib/supabase/route";

/**
 * Where the staff screens send someone whose session ran out (idle too long, or too long in total), or who ignored the
 * "are you still there?" question. It ends the session in the database first, then signs the person out everywhere,
 * and returns them to the staff sign-in with the reason.
 */
export async function GET(request: NextRequest) {
  const reason = endedReason(request.nextUrl.searchParams.get("reason"));
  const response = NextResponse.redirect(new URL(`/staff/signin?ended=${reason}`, request.url), 303);
  response.headers.set("cache-control", "no-store");
  const supabase = createRouteClient(request, response);
  await endStaffSession(supabase);
  await supabase.auth.signOut();
  return response;
}
