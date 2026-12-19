import Link from "next/link";
import { BrandArc } from "@/components/brand-arc";
import { CafeArt, ResearchArt } from "@/components/door-art";
import { HeroTicket } from "@/components/hero-ticket";
import { PageShell } from "@/components/page-shell";
import { PendingMark } from "@/components/pending-link";
import { DOORS } from "@/lib/brand";
import { getMessages } from "@/lib/i18n";
import { doorUrl, siteEnv } from "@/lib/sites";

export default function Home() {
  const m = getMessages();
  const h = m.home;
  const tags = { cafe: h.doorsTag, research: h.researchTag };
  const art = { cafe: <CafeArt className="h-20 w-28 text-signal sm:h-28 sm:w-40" />, research: <ResearchArt className="h-20 w-28 text-signal sm:h-28 sm:w-40" /> };
  return (
    <PageShell bleed>
      {/* The hero: what this is, and a request that plays through its four steps. */}
      <section className="band-forest relative overflow-hidden pt-36 pb-20 sm:pt-44 sm:pb-28">
        <BrandArc className="pointer-events-none absolute -right-48 -top-36 size-[46rem] text-forest-2 sm:-right-24 lg:-right-10" />
        <div className="wrap relative grid items-center gap-14 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
          <div className="enter">
            <h1 className="h-hero max-w-[15ch]" style={{ "--i": 0 } as React.CSSProperties}>{h.title}</h1>
            <p className="mt-6 max-w-[46ch] text-lg leading-relaxed text-on-forest-muted sm:text-xl" style={{ "--i": 1 } as React.CSSProperties}>{h.intro}</p>
            <div className="mt-9 flex flex-wrap gap-3" style={{ "--i": 2 } as React.CSSProperties}>
              <Link href="/signin" className="btn btn-bright press">{h.start}<PendingMark /></Link>
              <Link href="#doors" className="btn btn-ghost-light press">{h.browse}</Link>
            </div>
            <p className="mt-4 text-sm text-on-forest-muted" style={{ "--i": 3 } as React.CSSProperties}>{h.browseNote}</p>
            <ul className="mt-10 flex flex-wrap gap-x-7 gap-y-2 text-sm font-medium" style={{ "--i": 4 } as React.CSSProperties}>
              {h.assure.map((a) => (
                <li key={a} className="flex items-center gap-2"><span aria-hidden className="size-2 rounded-full bg-bright" />{a}</li>
              ))}
            </ul>
          </div>
          <div className="mx-auto w-full max-w-sm lg:max-w-none lg:justify-self-end lg:w-[27rem]" style={{ animation: "rise 800ms var(--ease-out) 350ms both" }}>
            <HeroTicket />
          </div>
        </div>
      </section>

      {/* The two doors. */}
      <section aria-labelledby="doors" className="section-gap">
        <div className="wrap">
          <div className="grid gap-4 md:grid-cols-[1fr_1fr] md:items-end">
            <h2 id="doors" className="h-section">{m.doors.heading}</h2>
            <p className="max-w-[52ch] text-muted md:justify-self-end">{m.doors.intro}</p>
          </div>
          <ul className="mt-12 grid gap-6 md:grid-cols-2">
            {DOORS.map((d) => (
              <li key={d.slug} className="min-w-0">
                <Link href={doorUrl(d.slug, siteEnv())} className={`group flex h-full min-h-[21rem] flex-col justify-between gap-10 rounded-card border border-line p-7 transition-[transform,border-color] duration-300 hover:border-ink sm:p-9 ${d.slug === "cafe" ? "bg-mint" : "bg-surface"}`}>
                  <div>
                    <div className="flex items-start justify-between gap-6">
                      <h3 className="font-display text-3xl font-bold leading-tight tracking-tight">{m.doors[d.slug].name}</h3>
                      <span className="shrink-0 transition-transform duration-500 ease-out group-hover:-rotate-3 group-hover:scale-105">{art[d.slug]}</span>
                    </div>
                    <p className="mt-4 max-w-[44ch] text-lg leading-relaxed text-muted">{m.doors[d.slug].summary}</p>
                  </div>
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <ul className="flex flex-wrap gap-2">
                      {tags[d.slug].map((t) => <li key={t} className="chip bg-surface">{t}</li>)}
                    </ul>
                    <span className="btn btn-primary press">{m.doors.open}<PendingMark /></span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* How a request works: a real sequence, so it is numbered, and its line draws as it comes into view. */}
      <section aria-labelledby="how" className="border-y border-line bg-surface section-gap">
        <div className="wrap">
          <h2 id="how" className="h-section max-w-[18ch]">{h.stepsHeading}</h2>
          <ol className="relative mt-14 grid gap-10 md:grid-cols-4 md:gap-6">
            <span aria-hidden className="scroll-draw absolute left-5 right-5 top-5 hidden h-0.5 bg-signal md:block" />
            {h.steps.map((s, i) => (
              <li key={s.title} className="relative md:pr-4">
                <span aria-hidden className="relative z-10 grid size-10 place-items-center rounded-full border-2 border-signal bg-surface font-mono text-base font-semibold text-signal">{i + 1}</span>
                <h3 className="mt-5 font-display text-xl font-bold leading-snug">{s.title}</h3>
                <p className="mt-2 max-w-[30ch] text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* What to expect, on the deep green. */}
      <section aria-labelledby="trust" className="band-forest section-gap">
        <div className="wrap">
          <h2 id="trust" className="h-section">{h.trustHeading}</h2>
          <ul className="mt-12 grid gap-10 md:grid-cols-3">
            {h.trust.map((x) => (
              <li key={x.title} className="border-t-2 border-bright pt-5">
                <h3 className="font-display text-xl font-bold leading-snug">{x.title}</h3>
                <p className="mt-3 max-w-[38ch] text-on-forest-muted">{x.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Questions. Native disclosure: it works without script and from the keyboard. */}
      <section aria-labelledby="faq" className="section-gap">
        <div className="wrap grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
          <h2 id="faq" className="h-section max-w-[14ch] lg:sticky lg:top-8 lg:self-start">{h.faqHeading}</h2>
          <div className="faq">
            {h.faq.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p className="faq-body">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* The close. */}
      <section aria-labelledby="start" className="pb-20 sm:pb-28">
        <div className="wrap">
          <div className="relative overflow-hidden rounded-card bg-bright px-7 py-12 text-on-bright sm:px-14 sm:py-16">
            <BrandArc className="pointer-events-none absolute -right-24 -bottom-40 size-[26rem] text-white/30" />
            <div className="relative max-w-xl">
              <h2 id="start" className="h-section">{h.cta.title}</h2>
              <p className="mt-4 text-lg">{h.cta.body}</p>
              <Link href="/signin" className="btn press mt-8 bg-forest text-on-forest hover:bg-forest-2">{h.start}<PendingMark /></Link>
            </div>
          </div>
        </div>
      </section>
    </PageShell>
  );
}
