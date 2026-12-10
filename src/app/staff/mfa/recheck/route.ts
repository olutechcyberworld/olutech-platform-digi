import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOrigin } from "@/lib/http/origin";
import { logProofRefused, staffProofFor } from "@/lib/staff/client";
import { sessionIdFromAccessToken, startStaffSession, touchStaffSession } from "@/lib/staff/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createRouteClient } from "@/lib/supabase/route";

const body = z.object({ code: z.string().transform((c) => c.replace(/\s/g, "")).pipe(z.string().regex(/^\d{6,8}$/)) });
const NO_STORE = { "cache-control": "no-store" };

/**
 * The authenticator code asked for in place, near the end of the total time limit, so that a person who is working is not
 * signed out in the middle of it. It works only for a staff session that is still live, checks the code on the server,
 * and then restarts the session's clocks. A copied token cannot answer it, because it needs the person's authenticator.
 * The reply says only whether it worked.
 */
export async function POST(request: NextRequest) {
  const fail = (code: number, reason: string) => NextResponse.json({ ok: false, reason }, { status: code, headers: NO_STORE });
  if (!isSameOrigin(request)) return fail(403, "origin");

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(400, "invalid");

  const holder = NextResponse.next();
  const supabase = createRouteClient(request, holder);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return fail(401, "signed_out");

  // Only a session that is live right now may be renewed. An expired one must sign in again from the start.
  let live = false;
  try {
    const { headers, keyMissing } = await staffProofFor(supabase);
    const staffClient = Object.keys(headers).length > 0 ? createRouteClient(request, holder, { headers }) : supabase;
    const status = await touchStaffSession(staffClient);
    if (status.reason === "proof") logProofRefused(keyMissing);
    live = status.live;
  } catch {
    return fail(503, "unavailable");
  }
  if (!live) return fail(401, "session");

  const { data: factors } = await supabase.auth.mfa.listFactors();
  const factor = factors?.totp?.find((f) => f.status === "verified");
  if (!factor) return fail(400, "no_factor");

  const { data, error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: parsed.data.code });
  if (error || !data) return fail(400, "code");

  const sessionId = sessionIdFromAccessToken(data.access_token);
  if (!sessionId) {
    console.error("staff recheck: the sign-in token carried no session id");
    return fail(500, "session");
  }
  try {
    await startStaffSession(createAdminClient(), user.id, sessionId);
  } catch {
    return fail(500, "session");
  }

  const out = NextResponse.json({ ok: true }, { headers: NO_STORE });
  holder.cookies.getAll().forEach((c) => out.cookies.set(c));
  return out;
}
