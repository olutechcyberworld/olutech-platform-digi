import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { NotYetOpen } from "@/components/not-yet-open";
import { PageShell } from "@/components/page-shell";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { getPublicEnv } from "@/lib/env/public";
import { getMessages } from "@/lib/i18n";
import { formatMinor } from "@/lib/money";
import { loadService } from "@/lib/services/catalogue";
import { buildPriceList } from "@/lib/services/price-list";
import { resolveText } from "@/lib/services/translations";

export const metadata: Metadata = { title: "Service" };
type Params = Promise<{ slug: string }>;

async function ServiceContent({ params }: { params: Params }) {
  const { slug } = await params;
  const m = getMessages().services;
  const { customer } = await getCurrentCustomer();
  const service = await loadService(slug, { preview: customer?.is_test === true });
  if (!service) return <NotYetOpen contactEmail={getPublicEnv().NEXT_PUBLIC_CONTACT_EMAIL} />;

  const { translations } = service.version;
  const name = resolveText(translations, "en", "labels", "service.name")?.text ?? slug;
  const scope = translations.en?.scopeStatement;
  const prices = buildPriceList(service.rules, service.prices, translations, "en");

  return (
    <>
      {!service.live && <p role="note" className="mb-6 rounded-md border border-line bg-surface px-4 py-3 text-sm">{m.previewBanner}</p>}
      <h1 className="text-3xl font-semibold tracking-tight">{name}</h1>
      {scope && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold">{m.scopeHeading}</h2>
          <p className="mt-2 max-w-[65ch] whitespace-pre-line text-muted">{scope}</p>
        </section>
      )}
      {prices.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold">{m.priceHeading}</h2>
          <ul className="mt-2 max-w-md divide-y divide-line text-sm">
            {prices.map((p) => (
              <li key={p.key} className="flex justify-between gap-4 py-2">
                <span>{p.label}{p.kind === "each" ? " (each)" : ""}</span>
                <span>{p.kind === "extra" ? "+ " : ""}{formatMinor(p.amountMinor, service.rules.currency)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Link href={`/services/${slug}/request`} className="mt-10 inline-block rounded-md bg-signal px-5 py-3 text-base font-medium text-on-signal hover:opacity-90">
        {m.startRequest}
      </Link>
      <p className="mt-6"><Link href="/services" className="text-sm text-muted underline">{m.allServices}</Link></p>
    </>
  );
}

export default function ServicePage({ params }: { params: Params }) {
  return (
    <PageShell>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <ServiceContent params={params} />
      </Suspense>
    </PageShell>
  );
}
