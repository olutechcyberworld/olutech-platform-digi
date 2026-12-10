import { NextResponse, type NextRequest } from "next/server";
import { isSameOrigin } from "@/lib/http/origin";
import { logProofRefused, staffProofFor } from "@/lib/staff/client";
import { touchStaffSession, type SessionStatus } from "@/lib/staff/session";
import { createRouteClient } from "@/lib/supabase/route";

const NO_STORE = { "cache-control": "no-store" };

/**
 * The staff screens call this while the person is active, and when they press "I am still here". It extends a live
 * session and says how long the session may still last. It cannot revive a session that has already expired, so the
 * answer to a copied or abandoned session is always "not live".
 */
export async function POST(request: NextRequest) {
  const answer = (status: SessionStatus | null, code: number, holder?: NextResponse) => {
    const out = NextResponse.json(
      status
        ? { live: status.live, idleSeconds: status.idleSeconds, limitSecondsLeft: status.limitSecondsLeft, reason: status.reason === "proof" ? "none" : status.reason }
        : { live: false, reason: "none" },
      { status: code, headers: NO_STORE },
    );
    holder?.cookies.getAll().forEach((c) => out.cookies.set(c));
    return out;
  };

  if (!isSameOrigin(request)) return answer(null, 403);

  const holder = NextResponse.next();
  const supabase = createRouteClient(request, holder);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return answer(null, 401, holder);

  try {
    // The staff request carries the server's proof; the database refuses it without.
    const { headers, keyMissing } = await staffProofFor(supabase);
    const staffClient = Object.keys(headers).length > 0 ? createRouteClient(request, holder, { headers }) : supabase;
    const status = await touchStaffSession(staffClient);
    if (status.reason === "proof") logProofRefused(keyMissing);
    return answer(status, status.live ? 200 : 401, holder);
  } catch {
    // A database fault is not a sign-out: the screen keeps its own clock and asks again.
    return NextResponse.json({ live: true, unavailable: true }, { status: 503, headers: NO_STORE });
  }
}
