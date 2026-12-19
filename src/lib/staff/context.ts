import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { logProofRefused, staffProofFor } from "./client";
import { sessionEndedPath, touchStaffSession } from "./session";
import { decideStaffState, type StaffRow, type StaffState } from "./state";

/**
 * Who is this visitor, as far as the staff area is concerned. Call inside a <Suspense> boundary, like getSessionUser.
 * One request makes one lookup however many parts of the page ask (the navigation, the page, a form), so the session is
 * touched once and the database is asked once.
 */
export const getStaffContext = cache(async function getStaffContext() {
  const { supabase, user } = await getSessionUser();
  if (!user) return { supabase, state: decideStaffState({ signedIn: false, staff: null, level: null, verifiedTotpFactorIds: [] }) };

  // A staff member can always read their own record, even before the second step, so the app can ask for it.
  const { data: staff } = await supabase
    .from("staff_users")
    .select("id, role, full_name, email, active")
    .eq("auth_user_id", user.id)
    .maybeSingle<StaffRow>();
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verified = (factors?.all ?? []).filter((f) => f.factor_type === "totp" && f.status === "verified").map((f) => f.id);
  const level = aal?.currentLevel === "aal2" ? "aal2" : "aal1";

  // Every staff page load counts as activity. The database decides whether the session is still live, and an expired
  // session is reported here, never revived.
  // From here on staff requests carry the server's proof, so the database accepts them.
  let client = supabase;
  let session = null;
  if (staff?.active && level === "aal2") {
    const { headers, keyMissing } = await staffProofFor(supabase);
    if (Object.keys(headers).length > 0) client = await createClient({ headers });
    session = await touchStaffSession(client);
    if (session.reason === "proof") logProofRefused(keyMissing);
  }

  return {
    supabase: client,
    state: decideStaffState({ signedIn: true, staff: staff ?? null, level, verifiedTotpFactorIds: verified, session }),
  };
});

/** For staff pages and staff server actions. Sends anyone who is not fully signed in to the right step. */
export async function requireStaff() {
  const { supabase, state } = await getStaffContext();
  redirectUnless(state);
  return { supabase, staff: (state as Extract<StaffState, { state: "ready" }>).staff };
}

function redirectUnless(state: StaffState): asserts state is Extract<StaffState, { state: "ready" }> {
  switch (state.state) {
    case "ready":
      return;
    case "anonymous":
      redirect("/staff/signin");
    case "not_staff":
      redirect("/staff/signin?error=not_staff");
    case "session_ended":
      redirect(sessionEndedPath(state.reason));
    default:
      redirect("/staff/mfa");
  }
}
