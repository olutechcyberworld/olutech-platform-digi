/**
 * Who can hold what (patch 0013, simplified in patch 0017). The names of the roles and the languages staff can serve live here
 * once, so the registration form, the team list, the welcome email and the staff home all say the same thing. A role has no
 * door: this platform is the cafe only (docs/ARCHITECTURE.md).
 */
export type TeamRole = "operator" | "reviewer";

export const ROLE_NAMES: Record<TeamRole, string> = { operator: "Operator", reviewer: "Reviewer" };

/** Every role a non-admin can be given, in the order the form shows them. */
export const ROLE_CHOICES: readonly TeamRole[] = ["operator", "reviewer"];

export const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "yo", label: "Yoruba" },
  { code: "ha", label: "Hausa" },
  { code: "pcm", label: "Nigerian Pidgin" },
] as const;

export function sortRoles(roles: readonly TeamRole[]): TeamRole[] {
  return [...new Set(roles)].sort((a, b) => a.localeCompare(b));
}

/** "Operator; Reviewer". */
export function rolesLabel(roles: readonly TeamRole[]): string {
  return sortRoles(roles).map((r) => ROLE_NAMES[r]).join("; ");
}
