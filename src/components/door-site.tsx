import Link from "next/link";
import { BrandArc } from "@/components/brand-arc";
import { CafeArt, ResearchArt } from "@/components/door-art";
import { PendingMark } from "@/components/pending-link";
import type { DoorSlug } from "@/lib/brand";
import { getMessages } from "@/lib/i18n";

const rise = (i: number) => ({ "--i": i }) as React.CSSProperties;

/**
 * A door's own marketing page (layout A, with the bleed hero). One structure for both doors, with each door's words from
 * `doorSites` in en.ts. It says nothing about which services are open: a visitor learns that at the service itself.
 * Every claim restates what the service pages and the platform already say (DESIGN.md section 10).
 */
export function DoorSite({ door }: { door: DoorSlug }) {
  const m = getMessages();
  const site = m.doorSites[door];
  const d = m.doors[door];
  const art = door === "cafe" ? <CafeArt className="h-16 w-24 text-signal sm:h-20 sm:w-28" /> : <ResearchArt className="h-16 w-24 text-signal sm:h-20 sm:w-28" />;
  const audience = "audience" in site ? site.audience : null;

  return (
    <>
      <section aria-labelledby={`${door}-title`} className="band-forest relative overflow-hidden pt-36 pb-20 sm:pt-44 sm:pb-28">
        <BrandArc className="pointer-events-none absolute -right-48 -top-36 size-[46rem] text-forest-2 sm:-right-24 lg:-right-10" />
        <div className="wrap relative grid items-center gap-14 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
          <div className="enter">
            <p className="font-display text-lg font-bold text-bright" style={rise(0)}>
              {d.official}<span className="ml-3 text-sm font-medium text-on-forest-muted">{d.descriptor}</span>
            </p>
            <h1 id={`${door}-title`} className="h-hero mt-4 max-w-[16ch]" style={rise(1)}>{site.title}</h1>
            <p className="mt-6 max-w-[48ch] text-lg leading-relaxed text-on-forest-muted sm:text-xl" style={rise(2)}>{site.intro}</p>
            {audience && <p className="mt-3 max-w-[48ch] text-base text-on-forest-muted" style={rise(2)}>{audience}</p>}
            <div className="mt-9 flex flex-wrap gap-3" style={rise(3)}>
              <Link href={site.primary.href} className="btn btn-bright press">{site.primary.label}<PendingMark /></Link>
              <Link href={site.secondary.href} className="btn btn-ghost-light press">{site.secondary.label}</Link>
            </div>
            <ul className="mt-10 flex flex-wrap gap-x-7 gap-y-2 text-sm font-medium" style={rise(4)}>
              {site.assure.map((a) => (
                <li key={a} className="flex items-center gap-2"><span aria-hidden className="size-2 rounded-full bg-bright" />{a}</li>
              ))}
            </ul>
          </div>

          <div className="mx-auto w-full max-w-sm lg:max-w-none lg:justify-self-end lg:w-[27rem]" style={{ animation: "rise 800ms var(--ease-out) 350ms both" }}>
            <div className="stack-card p-6 text-ink sm:p-7">
              <div className="flex items-start justify-between gap-4">
                <h2 className="font-display text-xl font-bold leading-snug">{site.panel.heading}</h2>
                {art}
              </div>
              {"items" in site.panel ? (
                <ul className="mt-5 grid gap-3">
                  {site.panel.items.map((x) => (
                    <li key={x} className="flex gap-3"><span aria-hidden className="mt-2 size-2 shrink-0 rounded-full bg-signal" /><span>{x}</span></li>
                  ))}
                </ul>
              ) : (
                <ol className="mt-5 grid gap-4">
                  {site.panel.steps.map((s) => (
                    <li key={s.who} className="grid grid-cols-[4.5rem_1fr] gap-3">
                      <span className="chip bg-mint text-signal self-start justify-self-start">{s.who}</span>
                      <span>{s.what}</span>
                    </li>
                  ))}
                </ol>
              )}
              <p className="mt-6 border-t border-line pt-4 text-sm text-muted">{site.panel.note}</p>
            </div>
          </div>
        </div>
      </section>

      {/* What we do: a list of rows rather than a grid of cards, because each one has a sentence of its own to say. */}
      <section id="what" aria-labelledby={`${door}-what`} className="section-gap scroll-mt-8">
        <div className="wrap">
          <div className="grid gap-4 md:grid-cols-[1fr_1fr] md:items-end">
            <h2 id={`${door}-what`} className="h-section max-w-[16ch]">{site.whatHeading}</h2>
            <p className="max-w-[52ch] text-muted md:justify-self-end">{site.whatIntro}</p>
          </div>
          <ul className="mt-12 border-b border-line">
            {site.families.map((f) => (
              <li key={f.title} className="grid gap-6 border-t border-line py-9 md:grid-cols-[0.9fr_1.1fr] md:gap-14">
                <div>
                  <h3 className="font-display text-2xl font-bold leading-snug">{f.title}</h3>
                  <p className="mt-3 max-w-[34ch] text-lg leading-relaxed text-muted">{f.lead}</p>
                </div>
                <div>
                  <ul className="grid gap-3">
                    {f.points.map((p) => (
                      <li key={p} className="flex gap-3"><span aria-hidden className="mt-2.5 size-2 shrink-0 rounded-full bg-signal" /><span className="max-w-[56ch]">{p}</span></li>
                    ))}
                  </ul>
                  <Link href={f.href} className="btn btn-secondary press mt-6">{f.cta}<PendingMark /></Link>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Where the line is: what we do and what stays with the customer. */}
      <section aria-labelledby={`${door}-line`} className="border-y border-line bg-surface section-gap">
        <div className="wrap">
          <h2 id={`${door}-line`} className="h-section max-w-[18ch]">{site.boundariesHeading}</h2>
          <ul className="mt-12 grid gap-10 md:grid-cols-3">
            {site.boundaries.map((b) => (
              <li key={b.title} className="border-t-2 border-signal pt-5">
                <h3 className="font-display text-xl font-bold leading-snug">{b.title}</h3>
                <p className="mt-3 max-w-[38ch] text-muted">{b.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* How a request works: a real sequence, so it is numbered. The same four steps as everywhere else. */}
      <section aria-labelledby={`${door}-how`} className="section-gap">
        <div className="wrap">
          <h2 id={`${door}-how`} className="h-section max-w-[18ch]">{m.doorSites.stepsHeading}</h2>
          <ol className="relative mt-14 grid gap-10 md:grid-cols-4 md:gap-6">
            <span aria-hidden className="scroll-draw absolute left-5 right-5 top-5 hidden h-0.5 bg-signal md:block" />
            {m.home.steps.map((s, i) => (
              <li key={s.title} className="relative md:pr-4">
                <span aria-hidden className="relative z-10 grid size-10 place-items-center rounded-full border-2 border-signal bg-canvas font-mono text-base font-semibold text-signal">{i + 1}</span>
                <h3 className="mt-5 font-display text-xl font-bold leading-snug">{s.title}</h3>
                <p className="mt-2 max-w-[30ch] text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* What to expect, on the deep green. */}
      <section aria-labelledby={`${door}-trust`} className="band-forest section-gap">
        <div className="wrap">
          <h2 id={`${door}-trust`} className="h-section">{site.trustHeading}</h2>
          <ul className="mt-12 grid gap-10 md:grid-cols-3">
            {site.trust.map((x) => (
              <li key={x.title} className="border-t-2 border-bright pt-5">
                <h3 className="font-display text-xl font-bold leading-snug">{x.title}</h3>
                <p className="mt-3 max-w-[38ch] text-on-forest-muted">{x.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Questions. Native disclosure, as on the home page. */}
      <section aria-labelledby={`${door}-faq`} className="section-gap">
        <div className="wrap grid gap-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
          <h2 id={`${door}-faq`} className="h-section max-w-[14ch] lg:sticky lg:top-8 lg:self-start">{site.faqHeading}</h2>
          <div className="faq">
            {site.faq.map((f) => (
              <details key={f.q}>
                <summary>{f.q}</summary>
                <p className="faq-body">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby={`${door}-start`} className="pb-20 sm:pb-28">
        <div className="wrap">
          <div className="relative overflow-hidden rounded-card bg-bright px-7 py-12 text-on-bright sm:px-14 sm:py-16">
            <BrandArc className="pointer-events-none absolute -right-24 -bottom-40 size-[26rem] text-white/30" />
            <div className="relative max-w-xl">
              <h2 id={`${door}-start`} className="h-section">{site.cta.title}</h2>
              <p className="mt-4 text-lg">{site.cta.body}</p>
              <Link href={site.cta.href} className="btn press mt-8 bg-forest text-on-forest hover:bg-forest-2">{site.cta.label}<PendingMark /></Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
