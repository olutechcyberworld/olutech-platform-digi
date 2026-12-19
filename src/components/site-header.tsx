import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";
import { HeaderAccount } from "@/components/header-account";
import { DOORS } from "@/lib/brand";
import { getMessages } from "@/lib/i18n";
import { doorUrl, siteEnv } from "@/lib/sites";

/** `overlay`: lies over the deep green hero of the home page instead of having a bar of its own. */
export function SiteHeader({ overlay = false }: { overlay?: boolean }) {
  const m = getMessages();
  const door = overlay ? "text-on-forest hover:bg-white/10" : "hover:bg-wash";
  return (
    <header className={overlay ? "absolute inset-x-0 top-0 z-20 text-on-forest" : "border-b border-line bg-surface"}>
      <div className="wrap flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-3">
        <Link href="/" className="flex items-center gap-3 rounded-control py-1">
          <BrandMark height={40} />
          <span className="leading-tight">
            <span className="block font-display text-lg font-bold tracking-tight">{m.brandParts.company}</span>
            <span className={`block text-sm ${overlay ? "text-on-forest-muted" : "text-muted"}`}>{m.brandParts.product}</span>
          </span>
        </Link>
        {/* On a phone the doors sit on a row of their own under the logo and the sign-in button stays beside it. */}
        <nav aria-label={m.nav.main} className={`order-3 -mx-3 flex w-full flex-wrap pt-1 sm:order-2 sm:mx-0 sm:ml-auto sm:w-auto sm:pt-0 ${overlay ? "border-t border-forest-line sm:border-0" : "border-t border-line sm:border-0"}`}>
          {DOORS.map((d) => (
            <Link key={d.slug} href={doorUrl(d.slug, siteEnv())} className={`rounded-control px-3 py-2 text-sm font-semibold ${door}`}>
              {m.doors[d.slug].name}
            </Link>
          ))}
        </nav>
        <HeaderAccount className={`btn btn-sm order-2 sm:order-3 ${overlay ? "btn-ghost-light" : "btn-secondary"}`} />
      </div>
    </header>
  );
}
