import { Suspense } from "react";
import { AppNav, type AppNavItem } from "@/components/app-nav";
import { getStaffContext } from "@/lib/staff/context";

/** What every signed-in staff member sees. */
export const STAFF_ITEMS: AppNavItem[] = [
  { href: "/staff", label: "Overview", icon: "grid", match: "/staff", exact: true },
  { href: "/staff/payments", label: "Payments", icon: "card", match: "/staff/payments" },
  { href: "/staff/work", label: "Work", icon: "briefcase", match: "/staff/work" },
  { href: "/staff/reconciliation", label: "Reconciliation", icon: "checklist", match: "/staff/reconciliation" },
];

/** Only an admin is given this link. The page, the actions and the database each refuse everyone else on their own. */
export const TEAM_ITEM: AppNavItem = { href: "/staff/team", label: "Team", icon: "team", match: "/staff/team" };

type Variant = "console" | "strip";

export const SERVICES_ITEM: AppNavItem = { href: "/staff/services", label: "Services", icon: "checklist", match: "/staff/services" };

/** The frame appears at once with the common links; an admin's extra link joins when the role is known. */
function NavSkeleton({ variant }: { variant: Variant }) {
  return <AppNav items={STAFF_ITEMS} variant={variant} />;
}

export async function RoleAwareNav({ variant }: { variant: Variant }) {
  const { state } = await getStaffContext();
  const isAdmin = state.state === "ready" && state.staff.role === "admin";
  return <AppNav items={isAdmin ? [...STAFF_ITEMS, SERVICES_ITEM, TEAM_ITEM] : STAFF_ITEMS} variant={variant} />;
}

export function StaffNav({ variant }: { variant: Variant }) {
  return (
    <Suspense fallback={<NavSkeleton variant={variant} />}>
      <RoleAwareNav variant={variant} />
    </Suspense>
  );
}
