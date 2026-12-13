import Link from "next/link";
import { connection } from "next/server";
import { NotYetOpen } from "@/components/not-yet-open";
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
          <h1 className="text-3xl font-semibold tracking-tight">{m.doors[door.slug].name}</h1>
          <p className="mt-2 max-w-[60ch] text-muted">{m.doors.pageIntro}</p>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2">
            {live.map((s) => (
              <li key={s.slug}>
                <Link href={`/services/${s.slug}`} className="block rounded-xl border border-line bg-surface p-6 hover:border-ink">
                  <span className="text-lg font-semibold">{s.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      {preview.length > 0 && (
        <section className="mt-10 max-w-xl rounded-xl border border-dashed border-line p-5" aria-label={m.doors.previewHeading}>
          <h2 className="text-base font-semibold">{m.doors.previewHeading}</h2>
          <p className="mt-1 text-sm text-muted">{m.doors.previewNote}</p>
          <ul className="mt-3 space-y-1 text-sm">
            {preview.map((s) => (
              <li key={s.slug}><Link href={`/services/${s.slug}`} className="underline underline-offset-4">{s.name}</Link></li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
