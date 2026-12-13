import Link from "next/link";
import { DOORS } from "@/lib/brand";
import { getMessages } from "@/lib/i18n";

export function SiteHeader() {
  const m = getMessages();
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-4">
        <Link href="/" className="text-base font-semibold tracking-tight">
          {m.brand}
        </Link>
        <nav className="flex items-center gap-3">
          {DOORS.map((d) => (
            <Link key={d.slug} href={d.href} className="hidden px-2 py-2 text-sm font-medium hover:underline sm:inline">
              {m.doors[d.slug].name}
            </Link>
          ))}
          <Link
            href="/signin"
            className="rounded-md border border-line px-3.5 py-2 text-sm font-medium hover:border-ink"
          >
            {m.nav.signIn}
          </Link>
        </nav>
      </div>
    </header>
  );
}
