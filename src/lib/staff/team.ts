/**
 * Who can hold what (patch 0013). The names of the roles and doors, and the text that describes them, live here once, so
 * the registration form, the team list, the welcome email and the staff home all say the same thing.
 */
import { DOORS, type DoorSlug } from "@/lib/brand";

export type TeamRole = "operator" | "reviewer";
export type AccessItem = { role: TeamRole; door: 1 | 2 };

export const DOOR_NAMES: Record<DoorSlug, string> = { cafe: "Digital cyber cafe", research: "Assisted research support" };
export const ROLE_NAMES: Record<TeamRole, string> = { operator: "Operator", reviewer: "Reviewer" };

export const LANGUAGES = [
  { code: "en", label: "English" },
  { code: "yo", label: "Yoruba" },
  { code: "ha", label: "Hausa" },
  { code: "pcm", label: "Nigerian Pidgin" },
] as const;

export function doorName(number: number): string {
  const door = DOORS.find((d) => d.number === number);
  return door ? DOOR_NAMES[door.slug] : `Door ${number}`;
}

/** Every role and door a non-admin can be given, in the order the form shows them. */
export const ACCESS_CHOICES: readonly AccessItem[] = DOORS.flatMap((d) => (["operator", "reviewer"] as const).map((role) => ({ role, door: d.number })));

/** "Operator, Digital cyber cafe". */
export function accessLabel(item: AccessItem): string {
  return `${ROLE_NAMES[item.role]}, ${doorName(item.door)}`;
}

export function accessKey(item: AccessItem): string {
  return `${item.role}:${item.door}`;
}

export function sortAccess(items: readonly AccessItem[]): AccessItem[] {
  return [...items].sort((a, b) => a.role.localeCompare(b.role) || a.door - b.door);
}
