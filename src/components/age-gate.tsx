"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getMessages, type Locale } from "@/lib/i18n";

/** Asks the customer's age and shows the data notice before the form can be used. Once per browser tab. */
export function AgeGate({ slug, language, notice }: { slug: string; language: Locale; notice: string }) {
  const m = getMessages(language).intake.age;
  const key = `age-ok:${slug}`;
  const ref = useRef<HTMLDialogElement>(null);
  const [no, setNo] = useState(false);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open && window.sessionStorage.getItem(key) !== "yes") d.showModal();
  }, [key]);
  const yes = () => {
    window.sessionStorage.setItem(key, "yes");
    ref.current?.close();
  };
  return (
    <dialog
      ref={ref}
      aria-labelledby="age-title"
      onCancel={(e) => e.preventDefault()}
      // A second Escape can close a dialog in some browsers: open it again until the question is answered.
      onClose={() => { if (window.sessionStorage.getItem(key) !== "yes") ref.current?.showModal(); }}
      className="m-auto max-h-[90dvh] w-[min(30rem,calc(100%-2rem))] overflow-y-auto rounded-card border border-line bg-surface p-6 text-ink shadow-lift backdrop:bg-forest/80 backdrop:backdrop-blur-sm"
    >
      <h2 id="age-title" className="font-display text-2xl font-extrabold leading-tight">{no ? m.stopTitle : m.title}</h2>
      {no ? (
        <>
          <p className="mt-3 text-muted">{slug.startsWith("nerd") ? m.stopNerd : m.stop}</p>
          <Link href="/" className="btn btn-primary press mt-5 w-full">{m.home}</Link>
          <button type="button" onClick={() => setNo(false)} className="link mt-4 block w-full text-center">{m.mistake}</button>
        </>
      ) : (
        <>
          <p className="mt-2 text-muted">{m.lead}</p>
          <div className="mt-4 rounded-control bg-mint p-4 text-sm">
            <p className="font-semibold">{m.notice}</p>
            <p className="mt-1">{notice}</p>
          </div>
          <div className="mt-5 grid gap-3">
            <button type="button" onClick={yes} className="btn btn-primary press w-full">{m.yes}</button>
            <button type="button" onClick={() => setNo(true)} className="btn btn-secondary w-full">{m.no}</button>
          </div>
        </>
      )}
    </dialog>
  );
}
