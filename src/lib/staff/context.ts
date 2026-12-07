import "server-only";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/session";
import { decideStaffState, type StaffRow, type StaffState } from "./state";

/** Who is this visitor, as far as the staff area is concerned. Call inside a <Suspense> boundary, like getSessionUser. */
export async function getStaffContext() {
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

  return {
    supabase,
    state: decideStaffState({ signedIn: true, staff: staff ?? null, level: aal?.currentLevel === "aal2" ? "aal2" : "aal1", verifiedTotpFactorIds: verified }),
  };
}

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
    default:
      redirect("/staff/mfa");
  }
}
