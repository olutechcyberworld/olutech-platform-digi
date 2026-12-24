import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";
import { getMessages } from "@/lib/i18n";

export function SiteFooter() {
  const m = getMessages();
  return (
    <footer className="band-forest">
      <div className="wrap grid gap-10 py-14 md:grid-cols-[1.4fr_1fr] md:items-end">
        <div>
          <BrandMark height={48} />
          <p className="mt-6 font-display text-xl font-bold leading-tight tracking-tight">{m.tagline}</p>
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
