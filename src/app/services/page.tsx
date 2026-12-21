import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { PageShell } from "@/components/page-shell";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { getMessages } from "@/lib/i18n";
import { listLiveServices, listPreviewServices } from "@/lib/services/catalogue";

export const metadata: Metadata = { title: getMessages().cafe.testHeading, robots: { index: false } };

/**
 * A page for test accounts only: every service, including those not open to customers yet, so a draft can be reached for
 * testing. Everyone else is sent to the home page.
 */
export default async function ServicesPage() {
  await connection();
  const { customer } = await getCurrentCustomer();
  if (customer?.is_test !== true) redirect("/");
  const m = getMessages();
  const live = await listLiveServices();
  const draft = await listPreviewServices();
  const rows = [...live.map((s) => ({ ...s, open: true })), ...draft.map((s) => ({ ...s, open: false }))];
  return (
    <PageShell>
      <h1 className="page-title">{m.cafe.testHeading}</h1>
      <p className="mt-2 max-w-[60ch] text-muted">{m.cafe.testIntro}</p>
      <section aria-labelledby="t-services" className="stack-card mt-8 max-w-xl p-6">
        <h2 id="t-services" className="font-display text-xl font-bold">{m.cafe.official}</h2>
        <ul className="mt-4 grid gap-2">
          {rows.map((s) => (
            <li key={s.slug} className="flex flex-wrap items-baseline gap-x-3">
              <Link href={`/services/${s.slug}`} className="link font-medium">{s.name}</Link>
              {!s.open && <span className="text-sm text-muted">{m.cafe.testNotOpen}</span>}
            </li>
          ))}
          {rows.length === 0 && <li className="text-muted">No services yet.</li>}
        </ul>
      </section>
    </PageShell>
  );
}
