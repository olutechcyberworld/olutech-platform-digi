import Link from "next/link";
import type { ReactNode } from "react";
import { getMessages } from "@/lib/i18n";
import { StaffIdleGuard } from "@/components/staff/idle-guard";

/** Frame for the staff area: its own header, no customer navigation, never indexed. */
export function StaffShell({ children, signedIn = false }: { children: ReactNode; signedIn?: boolean }) {
  const m = getMessages();
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-4">
          <Link href="/staff" className="text-base font-semibold tracking-tight">
            {m.brand} <span className="font-normal text-muted">staff</span>
          </Link>
          {signedIn && (
            <nav aria-label="Staff" className="flex flex-wrap items-center gap-1 text-sm">
              <Link href="/staff/payments" className="px-3 py-2 font-medium hover:underline">Payments</Link>
              <Link href="/staff/work" className="px-3 py-2 font-medium hover:underline">Work</Link>
              <Link href="/staff/reconciliation" className="px-3 py-2 font-medium hover:underline">Reconciliation</Link>
              <Link href="/staff/team" className="px-3 py-2 font-medium hover:underline">Team</Link>
              <form action="/auth/signout" method="post">
                <button type="submit" className="rounded-md border border-line px-3 py-2 font-medium hover:border-ink">{m.nav.signOut}</button>
              </form>
            </nav>
          )}
        </div>
      </header>
      {signedIn && <StaffIdleGuard />}
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-5 py-8 sm:py-10">{children}</main>
    </div>
  );
}
