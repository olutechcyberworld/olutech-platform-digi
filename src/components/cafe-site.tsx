import { BrandArc } from "@/components/brand-arc";
import { Finder, SearchBox, ServiceGrid, Ticket, Typed } from "@/components/home-live";
import { getMessages } from "@/lib/i18n";
import type { CatalogueItem } from "@/lib/services/catalogue";
import Link from "next/link";

const full = "flex min-h-svh scroll-mt-28 flex-col justify-center py-20";
const h2 = "reveal font-display text-[clamp(2.375rem,1.6rem+2.6vw,3.5rem)] font-extrabold leading-[1.07] tracking-tight";

/** The home page. Words come from `cafeSite` in en.ts; services and prices come from the database. */
export function CafeSite({ services = [] }: { services?: CatalogueItem[] }) {
  const t = getMessages().cafeSite;
  return (
    <Finder items={services}>
      <div aria-hidden className="scroll-bar" />
      <section aria-labelledby="home-title" className="relative flex min-h-[calc(100svh-122px)] flex-col justify-center overflow-hidden border-b border-line bg-surface py-16">
        <BrandArc className="arc pointer-events-none absolute -right-24 -top-24 size-[38rem] text-wash" />
        <div className="wrap relative grid w-full items-center gap-12 lg:grid-cols-[1.15fr_0.85fr]">
          <div className="flex flex-col gap-6">
            <p className="font-display text-[clamp(1.625rem,1.2rem+1.7vw,2.375rem)] font-extrabold leading-tight text-balance text-signal">{t.welcome}</p>
            <h1 id="home-title" className="font-display text-[clamp(2.875rem,1.4rem+5vw,5rem)] font-extrabold leading-[1.07] tracking-tight">
              {t.title}<br /><span className="text-signal">{t.titleAccent}</span>
            </h1>
            <p className="max-w-[34ch] text-[clamp(1.375rem,1.15rem+0.8vw,1.75rem)] font-bold leading-snug text-pretty">
              <span className="rounded-sm bg-sun px-1.5 font-display font-extrabold text-on-sun">{t.introStat}</span> {t.intro}
            </p>
            <Typed />
            <SearchBox />
            <ul className="flex flex-wrap gap-x-6 gap-y-2 text-muted">
              {t.assure.map((a) => <li key={a} className="flex items-center gap-2"><span aria-hidden className="size-1.5 rounded-full bg-leaf" />{a}</li>)}
            </ul>
          </div>
          <Ticket />
        </div>
      </section>

      <div className="overflow-hidden bg-bright py-2.5 font-mono font-bold uppercase tracking-wider text-on-bright">
        <div className="marquee">
          {[0, 1].map((copy) => <ul key={copy} aria-hidden={copy === 1} className="flex">{t.ticker.map((w) => <li key={w} className="whitespace-nowrap px-6">● {w}</li>)}</ul>)}
        </div>
      </div>

      <section id="home-services" aria-labelledby="home-list" className={full}>
        <div className="wrap flex w-full flex-col gap-8">
          <div>
            <h2 id="home-list" className={h2}>{t.listHeading}</h2>
            <p className="mt-2 text-lg text-muted">{t.listIntro} <Link href="/services" className="link font-bold">{t.all}</Link></p>
          </div>
          <ServiceGrid />
        </div>
      </section>

      <section id="home-how" aria-labelledby="home-how-title" className={`${full} border-y border-line bg-surface`}>
        <div className="wrap w-full">
          <h2 id="home-how-title" className={h2}>{t.stepsHeading}</h2>
          <p className="mt-2 text-lg text-muted">{t.stepsIntro}</p>
          <ol className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {t.steps.map((s, i) => (
              <li key={s.title} className="reveal flex flex-col gap-3">
                <span className={`grid size-8 place-items-center rounded-full font-mono font-bold ${i < 2 ? "bg-signal text-on-signal" : i === 2 ? "border-2 border-ink bg-sun text-on-sun" : "border-2 border-edge"}`}>{i + 1}</span>
                <h3 className="font-display text-2xl font-extrabold">{s.title}</h3>
                <p className="text-lg text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section aria-labelledby="home-trust" className={`${full} bg-forest text-on-forest`}>
        <div className="wrap w-full">
          <h2 id="home-trust" className={h2}>{t.trustHeading}</h2>
          <p className="mt-2 text-lg text-on-forest-muted">{t.trustIntro}</p>
          <div className="mt-10 grid gap-8 border-t border-forest-line pt-8 md:grid-cols-3">
            {t.trust.map((x) => (
              <div key={x.title} className="reveal">
                <h3 className="font-display text-2xl font-extrabold">{x.title}</h3>
                <p className="mt-2 text-lg text-on-forest-muted">{x.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="home-faq" aria-labelledby="home-faq-title" className={full}>
        <div className="wrap grid w-full items-start gap-12 lg:grid-cols-[1fr_1.4fr]">
          <div>
            <h2 id="home-faq-title" className={h2}>{t.faqHeading}</h2>
            <p className="mt-3 text-lg text-muted">{t.faqIntro}</p>
            <p className="mt-6 border-t border-line pt-4 text-muted">{t.disclaimer}</p>
          </div>
          <div className="border-b border-line">
            {t.faq.map((f, i) => (
              <details key={f.q} open={i === 0} className="reveal group border-t border-line">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-display text-2xl font-extrabold">
                  {f.q}<span aria-hidden className="transition-transform group-open:rotate-180">⌄</span>
                </summary>
                <p className="max-w-prose pb-4 text-lg text-muted">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="home-close" className="bg-bright py-12 text-on-bright">
        <div className="wrap flex flex-wrap items-center justify-between gap-6">
          <div>
            <h2 id="home-close" className="font-display text-4xl font-extrabold">{t.closeHeading}</h2>
            <p className="mt-1 text-lg">{t.closeBody}</p>
          </div>
          <a href="#home-services" className="btn press bg-forest text-on-forest">{t.closeCta} <span aria-hidden>↑</span></a>
        </div>
      </section>
    </Finder>
  );
}
