import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { PageShell } from "@/components/page-shell";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { DOORS } from "@/lib/brand";
import { getMessages } from "@/lib/i18n";
import { listLiveServices, listPreviewServices } from "@/lib/services/catalogue";

export const metadata: Metadata = { title: getMessages().doors.testHeading, robots: { index: false } };

/**
 * A page for test accounts only: every service of both doors, including those not open to customers yet, so a draft can be
 * reached for testing. Everyone else is sent to the home page, which is where the doors are.
 */
export default async function ServicesPage() {
  await connection();
  const { customer } = await getCurrentCustomer();
  if (customer?.is_test !== true) redirect("/");
  const m = getMessages();
  const groups = await Promise.all(
    DOORS.map(async (d) => {
      const live = await listLiveServices(d.number);
      const draft = await listPreviewServices(d.number);
      return { door: d, live, draft };
    }),
  );
  return (
    <PageShell>
      <h1 className="page-title">{m.doors.testHeading}</h1>
      <p className="mt-2 max-w-[60ch] text-muted">{m.doors.testIntro}</p>
      <div className="mt-8 grid gap-6 md:grid-cols-2">
        {groups.map(({ door, live, draft }) => (
          <section key={door.slug} aria-labelledby={`t-${door.slug}`} className="stack-card p-6">
            <h2 id={`t-${door.slug}`} className="font-display text-xl font-bold">{m.doors[door.slug].official}</h2>
            <ul className="mt-4 grid gap-2">
              {[...live.map((s) => ({ ...s, open: true })), ...draft.map((s) => ({ ...s, open: false }))].map((s) => (
                <li key={s.slug} className="flex flex-wrap items-baseline gap-x-3">
                  <Link href={`/services/${s.slug}`} className="link font-medium">{s.name}</Link>
                  {!s.open && <span className="text-sm text-muted">{m.doors.testNotOpen}</span>}
                </li>
              ))}
              {live.length + draft.length === 0 && <li className="text-muted">No services yet.</li>}
            </ul>
          </section>
        ))}
      </div>
    </PageShell>
  );
}
