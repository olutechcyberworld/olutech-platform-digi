import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { NotYetOpen } from "@/components/not-yet-open";
import { PageShell } from "@/components/page-shell";
import { ServiceSkeleton } from "@/components/skeletons";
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
  const files = service.form.sections
    .flatMap((s) => s.fields)
    .filter((f) => f.type === "file")
    .map((f) => ({ key: f.key, label: resolveText(translations, "en", "labels", `field.${f.key}`)?.text ?? f.key }));

  return (
    <>
      {!service.live && <p role="note" className="notice mb-6">{m.previewBanner}</p>}
      <nav aria-label="Breadcrumb" className="mb-3 text-sm text-muted">
        <Link href="/services" className="link">{m.allServices}</Link> / <span aria-current="page">{name}</span>
      </nav>
      <h1 className="page-title">{name}</h1>
      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_22rem] lg:items-start lg:gap-14">
        <div className="grid gap-8">
          {files.length > 0 && (
            <section>
              <h2 className="section-title">{m.prepareHeading}</h2>
              <ul className="mt-3 list-disc pl-5 leading-relaxed">
                {files.map((f) => <li key={f.key}>{f.label}</li>)}
              </ul>
            </section>
          )}
          {scope && (
            <section>
              <h2 className="section-title">{m.scopeHeading}</h2>
              <p className="mt-3 max-w-[65ch] whitespace-pre-line leading-relaxed text-muted">{scope}</p>
            </section>
          )}
        </div>
        <aside className="card order-first p-6 lg:sticky lg:top-6 lg:order-last">
          {prices.length > 0 && (
            <section>
              <h2 className="section-title">{m.priceHeading}</h2>
              <ul className="mt-3 divide-y divide-line text-sm">
                {prices.map((p) => (
                  <li key={p.key} className="flex justify-between gap-4 py-2.5">
                    <span>{p.label}{p.kind === "each" ? " (each)" : ""}</span>
                    <span className="font-semibold tabular-nums">{p.kind === "extra" ? "+ " : ""}{formatMinor(p.amountMinor, service.rules.currency)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Link href={`/services/${slug}/request`} className={`btn btn-primary w-full ${prices.length > 0 ? "mt-6" : ""}`}>
            {m.startRequest}
          </Link>
        </aside>
      </div>
    </>
  );
}

export default function ServicePage({ params }: { params: Params }) {
  return (
    <PageShell>
      <Suspense fallback={<ServiceSkeleton />}>
        <ServiceContent params={params} />
      </Suspense>
    </PageShell>
  );
}
