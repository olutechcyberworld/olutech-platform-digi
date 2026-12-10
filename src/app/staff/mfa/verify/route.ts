import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { isSameOrigin } from "@/lib/http/origin";
import { sessionIdFromAccessToken, startStaffSession } from "@/lib/staff/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createRouteClient } from "@/lib/supabase/route";

const body = z.object({ factorId: z.string().uuid(), code: z.string().transform((c) => c.replace(/\s/g, "")).pipe(z.string().regex(/^\d{6,8}$/)) });
const NO_STORE = { "cache-control": "no-store" };

/**
 * Checks the authenticator code on the server, so that the server sees the moment a staff member proves themselves.
 * Only then does a staff session start, through the service role, so a copied sign-in token cannot start one.
 * The reply says only whether it worked, never why a code was refused.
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

  // Only an active staff member may start a staff session, and only a verified factor of their own can be used.
  const { data: staff } = await supabase.from("staff_users").select("id, active").eq("auth_user_id", user.id).maybeSingle();
  if (!staff?.active) return fail(403, "not_staff");

  const { data, error } = await supabase.auth.mfa.challengeAndVerify({ factorId: parsed.data.factorId, code: parsed.data.code });
  if (error || !data) return fail(400, "code");

  const sessionId = sessionIdFromAccessToken(data.access_token);
  if (!sessionId) {
    console.error("staff verify: the sign-in token carried no session id");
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
