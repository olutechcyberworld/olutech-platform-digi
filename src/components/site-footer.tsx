import Link from "next/link";
import { BrandLogo } from "@/components/brand-mark";
import { getMessages } from "@/lib/i18n";

export function SiteFooter() {
  const m = getMessages();
  return (
    <footer className="band-forest">
      <div className="wrap grid gap-10 py-14 md:grid-cols-[1.4fr_1fr] md:items-end">
        <div>
          <BrandLogo width={132} />
          <p className="mt-6 max-w-[18ch] font-display text-3xl font-bold leading-tight tracking-tight sm:text-4xl">{m.tagline}</p>
          <p className="mt-4 text-sm text-on-forest-muted">{m.brand}</p>
        </div>
        <nav className="flex gap-6 text-sm font-medium md:justify-end" aria-label={m.nav.legal}>
          <Link href="/service-schedule" className="link">Service Schedule</Link>
          <Link href="/terms" className="link">Terms</Link>
          <Link href="/privacy" className="link">Privacy</Link>
        </nav>
      </div>
    </footer>
  );
}
