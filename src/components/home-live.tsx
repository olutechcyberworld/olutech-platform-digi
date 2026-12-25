"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getMessages } from "@/lib/i18n";
import { formatMinor } from "@/lib/money";
import type { CatalogueItem } from "@/lib/services/catalogue";

const t = getMessages().cafeSite;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const naira = (n: number) => formatMinor(n, "NGN").replace(/\.00$/, "");
const price = (s: CatalogueItem) => (s.priceMinor === null ? t.priceOnPage : `${s.from ? `${t.from} ` : ""}${naira(s.priceMinor)}`);

type Find = { q: string; setQ: (v: string) => void; items: CatalogueItem[] };
const Ctx = createContext<Find>({ q: "", setQ: () => {}, items: [] });
const jump = () => document.getElementById("home-services")?.scrollIntoView({ behavior: still() ? "auto" : "smooth" });

export function Finder({ items, children }: { items: CatalogueItem[]; children: ReactNode }) {
  const [q, setQ] = useState("");
  return <Ctx.Provider value={{ q, setQ, items }}>{children}</Ctx.Provider>;
}

export function SearchBox() {
  const { q, setQ, items } = useContext(Ctx);
  return (
    <div className="grid max-w-xl gap-3">
      <form action="/services" role="search" onSubmit={(e) => { e.preventDefault(); jump(); }} className="flex gap-2">
        <input name="q" type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label={t.searchLabel} placeholder={t.searchHint} className="field min-w-0 flex-1" />
        <button type="submit" className="btn btn-primary press">{t.search}</button>
      </form>
      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">{t.common}</span>
          {items.slice(0, 3).map((s) => (
            <button key={s.slug} type="button" onClick={() => { setQ(s.name); jump(); }} className="min-h-10 rounded-full border border-line bg-wash px-3 font-bold hover:bg-mint">{s.name}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ServiceGrid() {
  const { q, items } = useContext(Ctx);
  const [cat, setCat] = useState("");
  const cats = [...new Set(items.map((s) => s.category).filter(Boolean))];
  const shown = items.filter((s) => (!cat || s.category === cat) && `${s.name} ${s.category}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      {cats.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {["", ...cats].map((c) => (
            <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)} className={`min-h-10 rounded-full border px-4 font-bold ${cat === c ? "border-signal bg-signal text-on-signal" : "border-line bg-surface hover:bg-wash"}`}>{c || t.allFilter}</button>
          ))}
        </div>
      )}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((s) => (
          <li key={s.slug} className="reveal">
            <Link href={`/services/${s.slug}`} className="flex h-full flex-col gap-3 rounded-card border border-line bg-surface p-6 hover:bg-wash">
              <span className="text-muted">{s.category}</span>
              <h3 className="font-display text-2xl font-extrabold leading-snug">{s.name}</h3>
              <span className="mt-auto flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-3">
                <span className="text-2xl font-bold tabular-nums">{price(s)}</span>
                <span className="font-bold text-signal">{t.view} <span aria-hidden>→</span></span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="text-muted">{items.length ? t.noMatch : t.empty}</p>}
    </>
  );
}

export function Typed() {
  const [s, set] = useState({ w: 0, n: t.typed[0].length, d: -1 });
  useEffect(() => {
    if (still()) return;
    const full = s.n === t.typed[s.w].length && s.d < 0;
    const id = setTimeout(() => set(({ w, n, d }) =>
      d < 0 && n === 0 ? { w: (w + 1) % t.typed.length, n: 0, d: 1 }
      : d > 0 && n === t.typed[w].length ? { w, n, d: -1 }
      : { w, n: n + d, d }), full ? 1700 : s.d > 0 ? 65 : 32);
    return () => clearTimeout(id);
  }, [s]);
  return (
    <p className="min-h-[2.6em] font-display text-2xl font-extrabold">
      <span className="sr-only">{`${t.typedPrefix} ${t.typed.join(" ")}`}</span>
      <span aria-hidden>{t.typedPrefix} <span className="text-signal">{t.typed[s.w].slice(0, s.n)}</span><span className="caret" /></span>
    </p>
  );
}

export function Ticket() {
  const jobs = useContext(Ctx).items.filter((s) => s.priceMinor !== null);
  const [tick, setTick] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || still()) return;
    const id = setInterval(() => { if (!document.hidden) setTick((v) => v + 1); }, 2600);
    return () => clearInterval(id);
  }, [paused]);
  if (!jobs.length) return null;
  const step = tick % 5;
  const job = jobs[Math.floor(tick / 5) % jobs.length];
  return (
    <div className={`float relative w-full max-w-sm justify-self-center rounded-[20px] bg-surface shadow-lift lg:left-[clamp(0px,calc(50vw_-_38rem),15rem)] lg:justify-self-end ${paused ? "[animation-play-state:paused]" : ""}`}>
      <div className="border-b-2 border-dashed border-edge/40 px-6 pb-4 pt-5">
        <p className="text-sm font-semibold text-muted">{t.ticket.label}</p>
        <p className="mt-1 font-display text-2xl font-extrabold leading-tight">{job.name}</p>
        <p className="mt-2 text-4xl font-extrabold tabular-nums">{price(job)}</p>
      </div>
      <span aria-hidden className={`absolute right-4 top-16 rounded-control border-4 border-signal px-3 font-mono text-2xl font-extrabold tracking-widest text-signal transition duration-300 ${step ? "-rotate-12 opacity-100" : "scale-200 opacity-0"}`}>{t.ticket.stamp}</span>
      <ol className="grid gap-3.5 px-6 pb-2 pt-4">
        {t.ticket.steps.map((label, i) => (
          <li key={label} className={`flex items-center gap-3 font-bold ${i > step ? "text-muted" : ""}`}>
            <span aria-hidden className={`grid size-7 flex-none place-items-center rounded-full border-2 text-xs ${i < step ? "border-signal bg-signal text-on-signal" : i === step ? "border-ink bg-sun text-on-sun" : "border-edge"}`}>{i < step ? "✓" : i + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      <div className="flex justify-end px-6 pb-4 motion-reduce:hidden">
        <button type="button" onClick={() => setPaused(!paused)} className="btn btn-sm btn-secondary">{paused ? t.ticket.play : t.ticket.pause}</button>
      </div>
    </div>
  );
}
