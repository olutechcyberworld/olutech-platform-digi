import Link from "next/link";
import type { ReactNode } from "react";
import { AppNav, type AppNavItem } from "@/components/app-nav";
import { BrandMark } from "@/components/brand-mark";
import { Icon } from "@/components/icons";
import { getMessages } from "@/lib/i18n";

/**
 * The frame of the signed-in customer area: a sidebar on a laptop, a bar of three tabs on a phone. `user` is streamed in
 * (it needs the session), so the frame itself appears at once.
 */
export function AppShell({ children, user }: { children: ReactNode; user: ReactNode }) {
  const m = getMessages();
  const items: AppNavItem[] = [
    { href: "/account", label: m.account.nav.requests, icon: "list", match: "/account" },
    { href: "/services", label: m.account.nav.newRequest, icon: "plus" },
  ];
  return (
    <div className="app-grid">
      <a href="#main" className="skip-link">{m.nav.skip}</a>
      <aside aria-label={m.account.nav.menu} className="sticky top-0 hidden h-dvh flex-col gap-6 border-r border-line bg-surface p-5 lg:flex">
        <Link href="/" className="flex items-center gap-3 rounded-control py-1">
          <BrandMark height={36} />
          <span className="leading-tight"><span className="block font-display text-base font-bold tracking-tight">{m.brandParts.company}</span><span className="block text-xs text-muted">{m.brandParts.product}</span></span>
        </Link>
        <nav aria-label={m.nav.main} className="grid gap-1"><AppNav items={items} variant="side" /></nav>
        <div className="mt-auto grid gap-3 border-t border-line pt-5">
          {user}
          <form action="/auth/signout" method="post">
            <button type="submit" className="flex w-full items-center gap-3 rounded-control px-3 py-2.5 text-sm font-semibold hover:bg-wash"><Icon name="logout" size={18} />{m.nav.signOut}</button>
          </form>
          <p className="flex gap-4 px-3 text-xs text-muted"><Link href="/terms" className="link">Terms</Link><Link href="/privacy" className="link">Privacy</Link></p>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="flex items-center justify-between border-b border-line bg-surface px-5 py-3 lg:hidden">
          <Link href="/" className="flex items-center gap-2.5"><BrandMark height={32} /><span className="font-display text-base font-bold tracking-tight">{m.brandParts.company}</span></Link>
        </header>
        <main id="main" className="flex-1 px-5 pt-8 pb-28 sm:px-8 lg:px-12 lg:pt-12 lg:pb-16">
          <div className="mx-auto max-w-5xl">{children}</div>
        </main>
      </div>

      <nav aria-label={m.nav.main} className="tabbar lg:hidden">
        <AppNav items={items} variant="tabs" />
        <form action="/auth/signout" method="post" className="contents">
          <button type="submit"><Icon name="logout" size={22} />{m.nav.signOut}</button>
        </form>
      </nav>
    </div>
  );
}
