import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";
import { DOORS, type Door } from "@/lib/brand";
import { getMessages } from "@/lib/i18n";

/**
 * The brand's own message for anything that is not open yet: a door with no live service, or a link to a service that is
 * not live. It is deliberately the same for both, so a visitor never sees a bare "not found" for something that is simply
 * not ready, and learns nothing about unpublished work. `door` names the door when the page is a door's own page.
 */
export function NotYetOpen({ door, contactEmail }: { door?: Door; contactEmail?: string }) {
  const m = getMessages();
  const n = m.doors.notYet;
  const doorName = door ? m.doors[door.slug].name : null;
  const other = door ? DOORS.find((d) => d.slug !== door.slug) : null;
  return (
    <section role="status" className="card mx-auto max-w-xl p-8 text-center">
      <div className="flex justify-center"><BrandMark height={52} /></div>
      <p className="mt-3 text-sm font-medium text-muted">{m.brand}</p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight">{doorName ? n.title.replace("{door}", doorName) : n.serviceTitle}</h1>
      <p className="mx-auto mt-3 max-w-[48ch] leading-relaxed text-muted">{n.body}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-sm font-medium">
        <Link href="/" className="btn btn-primary btn-sm">{n.browse}</Link>
        {other && <Link href={other.href} className="btn btn-secondary btn-sm">{n.other.replace("{door}", m.doors[other.slug].name)}</Link>}
      </div>
      {contactEmail && <p className="mt-6 text-sm text-muted">{n.contact} <a className="link" href={`mailto:${contactEmail}`}>{contactEmail}</a></p>}
    </section>
  );
}
