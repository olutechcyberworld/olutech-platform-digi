import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";
import { HeaderAccount } from "@/components/header-account";
import { ThemeToggle } from "@/components/theme-toggle";
import { getMessages } from "@/lib/i18n";

/** `overlay`: lies over the deep green hero of the home page instead of having a bar of its own. */
export function SiteHeader({ overlay = false }: { overlay?: boolean }) {
  const m = getMessages();
  const link = overlay ? "text-on-forest hover:bg-white/10" : "hover:bg-wash";
  return (
    <header className={overlay ? "absolute inset-x-0 top-0 z-20 text-on-forest" : "border-b border-line bg-surface"}>
      <div className="wrap flex items-center justify-between gap-2 py-3">
        <Link href="/" className="flex items-center gap-2 rounded-control py-1 sm:gap-3">
          <BrandMark height={40} />
          <span className="leading-tight">
            <span className="block font-display text-base font-bold sm:text-lg tracking-tight">{m.brandParts.company}</span>
            <span className={`block text-xs sm:text-sm ${overlay ? "text-on-forest-muted" : "text-muted"}`}>{m.brandParts.product}</span>
          </span>
        </Link>
        <div className="flex items-center gap-1 sm:gap-3">
          <nav aria-label={m.nav.main}>
            <Link href="/services" className={`rounded-control px-2 py-2 text-sm font-semibold sm:px-3 ${link}`}>{m.nav.services}</Link>
          </nav>
          <ThemeToggle className={link} />
          <HeaderAccount className={`btn btn-sm ${overlay ? "btn-ghost-light" : "btn-secondary"}`} />
        </div>
      </div>
    </header>
  );
}
