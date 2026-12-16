import Link from "next/link";
import { connection } from "next/server";
import { NotYetOpen } from "@/components/not-yet-open";
import { CafeArt, ResearchArt } from "@/components/door-art";
import { PendingMark } from "@/components/pending-link";
import { getCurrentCustomer } from "@/lib/auth/customer";
import type { Door } from "@/lib/brand";
import { getPublicEnv } from "@/lib/env/public";
import { getMessages } from "@/lib/i18n";
import { listLiveServices, listPreviewServices } from "@/lib/services/catalogue";

/** What a door's page shows: its live services, or the brand message when it has none. Server component. */
export async function DoorContent({ door }: { door: Door }) {
  await connection();
  const m = getMessages();
  const contactEmail = getPublicEnv().NEXT_PUBLIC_CONTACT_EMAIL;
  const [live, { customer }] = await Promise.all([listLiveServices(door.number), getCurrentCustomer()]);
  // Test accounts also see the draft services of the door, so they can try them before anyone else can.
  const preview = customer?.is_test === true ? await listPreviewServices(door.number) : [];

  return (
    <>
      {live.length === 0 ? (
        <NotYetOpen door={door} contactEmail={contactEmail} />
      ) : (
        <>
          <div className="grid items-end gap-6 sm:grid-cols-[1fr_auto]">
            <div>
              <h1 className="h-section">{m.doors[door.slug].name}</h1>
              <p className="mt-3 max-w-[56ch] text-lg text-muted">{m.doors.pageIntro}</p>
            </div>
            {door.slug === "cafe" ? <CafeArt className="hidden h-24 w-36 text-signal sm:block" /> : <ResearchArt className="hidden h-24 w-36 text-signal sm:block" />}
          </div>
          <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {live.map((s, i) => (
              <li key={s.slug} className="rise" style={{ "--i": i } as React.CSSProperties}>
                <Link href={`/services/${s.slug}`} className="stack-card group flex h-full min-h-40 flex-col justify-between gap-8 p-6 transition-colors hover:border-ink hover:bg-wash">
                  <span className="font-display text-2xl font-bold leading-tight tracking-tight">{s.name}</span>
                  <span className="link inline-flex items-center gap-2 font-semibold">{m.services.viewService}<PendingMark /></span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {preview.length > 0 && (
        <section className="stack-card mt-10 max-w-xl border-dashed p-5" aria-label={m.doors.previewHeading}>
          <h2 className="text-base font-semibold">{m.doors.previewHeading}</h2>
          <p className="mt-1 text-sm text-muted">{m.doors.previewNote}</p>
          <ul className="mt-3 space-y-1 text-sm">
            {preview.map((s) => (
              <li key={s.slug}><Link href={`/services/${s.slug}`} className="link">{s.name}</Link></li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
