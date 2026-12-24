import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";
import { HeaderAccount } from "@/components/header-account";
import { ThemeToggle } from "@/components/theme-toggle";
import { getMessages } from "@/lib/i18n";

export function SiteHeader() {
  const m = getMessages();
  const link = "hover:bg-wash";
  return (
    <header className="border-b border-line bg-surface">
      <div className="wrap flex items-center justify-between gap-2 py-3">
        <Link href="/" className="flex items-center gap-2 rounded-control py-1 sm:gap-3">
          <BrandMark height={40} />
          <span className="leading-tight">
            <span className="block font-display text-base font-bold sm:text-lg tracking-tight">{m.brandParts.company}</span>
            <span className={"block text-xs text-muted sm:text-sm"}>{m.brandParts.product}</span>
          </span>
        </Link>
        <div className="flex items-center gap-1 sm:gap-3">
          <nav aria-label={m.nav.main}>
            <Link href="/services" className={`rounded-control px-2 py-2 text-sm font-semibold sm:px-3 ${link}`}>{m.nav.services}</Link>
          </nav>
          <ThemeToggle className={link} />
          <HeaderAccount className={"btn btn-sm btn-secondary"} />
        </div>
      </div>
    </header>
  );
}
