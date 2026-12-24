import Link from "next/link";
import { BrandArc } from "@/components/brand-arc";
import { ServiceCards } from "@/components/service-cards";
import { getMessages } from "@/lib/i18n";
import type { CatalogueItem } from "@/lib/services/catalogue";

/** The home page. Words come from `cafeSite` in en.ts; services and prices come from the database. */
export function CafeSite({ services = [] }: { services?: CatalogueItem[] }) {
  const t = getMessages().cafeSite;
  return (
    <>
      <section aria-labelledby="home-title" className="band-forest relative overflow-hidden pt-36 pb-16 sm:pt-44 sm:pb-20">
        <BrandArc className="pointer-events-none absolute -right-48 -top-36 size-[46rem] text-forest-2 sm:-right-24" />
        <div className="wrap relative">
          <h1 id="home-title" className="h-hero max-w-[14ch]">{t.title}</h1>
          <p className="mt-5 max-w-[44ch] text-lg text-on-forest-muted sm:text-xl">{t.intro}</p>
          <form action="/services" role="search" className="mt-8 flex max-w-xl gap-2">
            <input name="q" type="search" aria-label={t.searchLabel} placeholder={t.searchHint} className="field min-w-0 flex-1 text-ink" />
            <button type="submit" className="btn btn-bright press">{t.search}</button>
          </form>
        </div>
      </section>

      <section id="home-services" aria-labelledby="home-list" className="section-gap">
        <div className="wrap">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="home-list" className="h-section">{t.listHeading}</h2>
            <Link href="/services" className="link font-semibold">{t.all}</Link>
          </div>
          <ServiceCards items={services.slice(0, 6)} />
        </div>
      </section>

      <section aria-labelledby="home-how" className="border-y border-line bg-surface section-gap">
        <div className="wrap">
          <h2 id="home-how" className="h-section">{t.stepsHeading}</h2>
          <ol className="mt-8 grid gap-6 sm:grid-cols-3">
            {t.steps.map((s, i) => (
              <li key={s.title}>
                <h3 className="font-display text-xl font-bold">{i + 1}. {s.title}</h3>
                <p className="mt-2 text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section aria-labelledby="home-faq" className="section-gap">
        <div className="wrap max-w-3xl">
          <h2 id="home-faq" className="h-section">{t.faqHeading}</h2>
          <div className="mt-6 border-b border-line">
            {t.faq.map((f) => (
              <details key={f.q} className="border-t border-line py-4">
                <summary className="cursor-pointer font-semibold">{f.q}</summary>
                <p className="mt-2 text-muted">{f.a}</p>
              </details>
            ))}
          </div>
          <p className="mt-8 text-sm text-muted">{t.disclaimer}</p>
        </div>
      </section>
    </>
  );
}
