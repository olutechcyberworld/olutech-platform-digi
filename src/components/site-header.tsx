import Link from "next/link";
import Image from "next/image";
import { HeaderAccount } from "@/components/header-account";
import { ThemeToggle } from "@/components/theme-toggle";
import { getMessages } from "@/lib/i18n";

export function SiteHeader() {
  const m = getMessages();
  const link = "hover:bg-wash";
  const links = [["/services", m.nav.services], ["/#home-how", m.nav.how], ["/#home-faq", m.nav.faq]].map(([href, label]) => (
    <Link key={href} href={href} className={`whitespace-nowrap rounded-control px-3 py-2 text-sm font-bold ${link}`}>{label}</Link>
  ));
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-surface">
      <div className="wrap flex items-center justify-between gap-2 py-3">
        <Link href="/" className="flex items-center gap-2 rounded-control py-1 sm:gap-3">
          <Image src="/brand/olutech-symbol.png" alt="" width={34} height={40} unoptimized priority />
          <span className="leading-tight">
            <span className="block font-display text-base font-bold sm:text-lg tracking-tight">{m.brandParts.company}</span>
            <span className={"block text-xs text-muted sm:text-sm"}>{m.brandParts.product}</span>
          </span>
        </Link>
        <div className="flex items-center gap-1 sm:gap-3">
          <nav aria-label={m.nav.main} className="hidden md:flex">{links}</nav>
          <ThemeToggle className={link} />
          <HeaderAccount className={"btn btn-sm btn-secondary"} />
        </div>
      </div>
      <nav aria-label={m.nav.main} className="wrap flex justify-between pb-2 md:hidden">{links}</nav>
    </header>
  );
}
