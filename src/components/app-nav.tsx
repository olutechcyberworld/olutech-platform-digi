"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/icons";
import { PendingMark } from "@/components/pending-link";

export type AppNavItem = { href: string; label: string; icon: IconName; /** The current page is under this path. */ match?: string; /** The current page is exactly this path. */ exact?: boolean };

/** The customer's navigation: a column in the sidebar, a row of tabs at the foot of a phone. Marks the page the person is on. */
export function AppNav({ items, variant }: { items: AppNavItem[]; variant: "side" | "tabs" | "console" | "strip" }) {
  const path = usePathname();
  return (
    <>
      {items.map((it) => {
        const active = it.exact ? path === it.match : it.match ? path === it.match || path.startsWith(`${it.match}/`) : false;
        const cls = variant === "side"
          ? `flex items-center gap-3 rounded-control px-3 py-2.5 text-sm font-semibold ${active ? "bg-mint text-signal" : "hover:bg-wash"}`
          : variant === "console"
            ? `flex items-center gap-3 rounded-control px-3 py-2.5 text-sm font-semibold ${active ? "bg-forest-2 text-on-forest" : "text-on-forest-muted hover:bg-white/10 hover:text-on-forest"}`
            : variant === "strip"
              ? `flex shrink-0 items-center gap-2 rounded-control px-3 py-2 text-sm font-semibold ${active ? "bg-forest-2 text-on-forest" : "text-on-forest-muted"}`
              : "";
        return (
          <Link key={it.href} href={it.href} aria-current={active ? "page" : undefined} className={cls}>
            <Icon name={it.icon} size={variant === "tabs" ? 22 : 18} />
            <span>{it.label}</span>
            {(variant === "side" || variant === "console") && <PendingMark className="ml-auto" />}
          </Link>
        );
      })}
    </>
  );
}
