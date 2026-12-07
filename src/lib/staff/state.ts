export type StaffRole = "admin" | "operator" | "reviewer";
export type StaffRow = { id: string; role: StaffRole; full_name: string | null; email: string; active: boolean };

export type StaffState =
  | { state: "anonymous" }
  | { state: "not_staff" }
  | { state: "needs_enrolment" }
  | { state: "needs_verification"; factorId: string }
  | { state: "ready"; staff: { id: string; role: StaffRole; name: string; email: string } };

/**
 * Decides what a signed-in visitor to the staff area may see. This is for the screens only: the database itself refuses
 * every staff function unless the sign-in token carries two-step verification (aal2), whatever this returns.
 */
export function decideStaffState(input: {
  signedIn: boolean;
  staff: StaffRow | null;
  level: "aal1" | "aal2" | null;
  verifiedTotpFactorIds: string[];
}): StaffState {
  if (!input.signedIn) return { state: "anonymous" };
  if (!input.staff || !input.staff.active) return { state: "not_staff" };
  if (input.level === "aal2") {
    return { state: "ready", staff: { id: input.staff.id, role: input.staff.role, name: input.staff.full_name?.trim() || input.staff.email, email: input.staff.email } };
  }
  const factorId = input.verifiedTotpFactorIds[0];
  return factorId ? { state: "needs_verification", factorId } : { state: "needs_enrolment" };
}
