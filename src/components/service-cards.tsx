import Link from "next/link";
import { getMessages } from "@/lib/i18n";
import { formatMinor } from "@/lib/money";
import type { CatalogueItem } from "@/lib/services/catalogue";

export function ServiceCards({ items }: { items: CatalogueItem[] }) {
  const t = getMessages().cafeSite;
  if (items.length === 0) return <p className="mt-6 text-muted">{t.empty}</p>;
  return (
    <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((s) => (
        <li key={s.slug}>
          <Link href={`/services/${s.slug}`} className="stack-card press flex h-full flex-col gap-2 p-5">
            <span className="text-sm text-muted">{s.category}</span>
            <span className="font-display text-lg font-bold leading-snug">{s.name}</span>
            <span className="mt-auto pt-2 text-2xl font-bold">{s.priceMinor === null ? t.priceOnPage : `${s.from ? `${t.from} ` : ""}${formatMinor(s.priceMinor, "NGN")}`}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
