import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";
import { getMessages } from "@/lib/i18n";

/**
 * The brand's own message for a service that is not open yet. It is deliberately the same for a service that is not live and for
 * an address that does not exist, so a visitor never sees a bare error for something that is simply not ready, and learns nothing
 * about unpublished work. (A page that really does not exist gets the "Are you lost?" page instead.)
 */
export function NotYetOpen({ contactEmail }: { contactEmail?: string }) {
  const m = getMessages();
  const n = m.doors.notYet;
  return (
    <section role="status" className="card mx-auto max-w-xl p-8 text-center">
      <div className="flex justify-center"><BrandMark height={52} /></div>
      <p className="mt-3 text-sm font-medium text-muted">{m.brand}</p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight">{n.serviceTitle}</h1>
      <p className="mx-auto mt-3 max-w-[48ch] leading-relaxed text-muted">{n.body}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-sm font-medium">
        <Link href="/" className="btn btn-primary btn-sm">{n.browse}</Link>
      </div>
      {contactEmail && <p className="mt-6 text-sm text-muted">{n.contact} <a className="link" href={`mailto:${contactEmail}`}>{contactEmail}</a></p>}
    </section>
  );
}
