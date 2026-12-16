import Link from "next/link";
import type { ReactNode } from "react";
import { AppNav, type AppNavItem } from "@/components/app-nav";
import { BrandMark } from "@/components/brand-mark";
import { Icon } from "@/components/icons";
import { StaffIdleGuard } from "@/components/staff/idle-guard";
import { getMessages } from "@/lib/i18n";

const ITEMS: AppNavItem[] = [
  { href: "/staff", label: "Overview", icon: "grid", match: "/staff", exact: true },
  { href: "/staff/payments", label: "Payments", icon: "card", match: "/staff/payments" },
  { href: "/staff/work", label: "Work", icon: "briefcase", match: "/staff/work" },
  { href: "/staff/reconciliation", label: "Reconciliation", icon: "checklist", match: "/staff/reconciliation" },
  { href: "/staff/team", label: "Team", icon: "team", match: "/staff/team" },
];

/**
 * Frame for the staff area: a console, not the public site. A deep green sidebar (a bar with a scrolling strip on a phone), no
 * customer navigation, never indexed. The dark frame is the same in both colour schemes, so a person can tell at a glance that
 * they are in the working area.
 */
export function StaffShell({ children, signedIn = false }: { children: ReactNode; signedIn?: boolean }) {
  const m = getMessages();
  const brand = (
    <Link href="/staff" className="flex items-center gap-3 rounded-control py-1">
      <BrandMark height={34} />
      <span className="font-display text-base font-bold tracking-tight">{m.brandParts.company}</span>
      <span className="rounded-full border border-on-forest/40 px-2.5 py-0.5 text-xs font-semibold">staff</span>
    </Link>
  );

  if (!signedIn) {
    return (
      <div className="flex min-h-dvh flex-col">
        <a href="#main" className="skip-link">{m.nav.skip}</a>
        <header className="band-forest"><div className="wrap py-3">{brand}</div></header>
        <main id="main" className="wrap flex-1 py-10 sm:py-14">{children}</main>
      </div>
    );
  }

  return (
    <div className="app-grid">
      <a href="#main" className="skip-link">{m.nav.skip}</a>
      <aside aria-label="Staff console" className="band-forest sticky top-0 hidden h-dvh flex-col gap-6 p-5 lg:flex">
        {brand}
        <nav aria-label="Staff" className="grid gap-1"><AppNav items={ITEMS} variant="console" /></nav>
        <form action="/auth/signout" method="post" className="mt-auto">
          <button type="submit" className="flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-sm font-semibold text-on-forest-muted hover:bg-white/10 hover:text-on-forest"><Icon name="logout" size={18} />{m.nav.signOut}</button>
        </form>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="band-forest lg:hidden">
          <div className="flex items-center justify-between gap-4 px-5 pt-3">
            {brand}
            <form action="/auth/signout" method="post"><button type="submit" aria-label={m.nav.signOut} className="rounded-control p-2 text-on-forest-muted hover:bg-white/10"><Icon name="logout" size={20} /></button></form>
          </div>
          <nav aria-label="Staff" className="flex gap-1 overflow-x-auto px-3 py-2"><AppNav items={ITEMS} variant="strip" /></nav>
        </header>
        <StaffIdleGuard />
        <main id="main" className="flex-1 px-5 py-8 sm:px-8 lg:px-12 lg:py-12">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
