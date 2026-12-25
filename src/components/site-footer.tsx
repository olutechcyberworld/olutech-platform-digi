import Link from "next/link";
import Image from "next/image";
import { getMessages } from "@/lib/i18n";

export function SiteFooter() {
  const m = getMessages();
  return (
    <footer className="band-forest">
      <div className="wrap grid gap-10 pb-24 pt-14 md:pb-14 md:grid-cols-[1.4fr_1fr] md:items-end">
        <div>
          <p className="flex items-center gap-3 font-display text-2xl font-extrabold"><Image src="/brand/olutech-symbol.png" alt="" width={41} height={48} unoptimized />{m.brand}</p>
          <p className="mt-6 font-display text-xl font-bold leading-tight tracking-tight">{m.tagline}</p>
          <p className="mt-4 text-sm text-on-forest-muted">OLUTECH DIGITALHUB ENTERPRISES</p>
        </div>
        <nav className="flex flex-wrap gap-6 text-sm font-medium md:justify-end" aria-label={m.nav.legal}>
          <Link href="/service-schedule" className="link">Service Schedule</Link>
          <Link href="/terms" className="link">Terms</Link>
          <Link href="/privacy" className="link">Privacy</Link>
        </nav>
      </div>
    </footer>
  );
}
