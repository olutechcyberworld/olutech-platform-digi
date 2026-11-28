import Link from "next/link";
import { PageShell } from "@/components/page-shell";

const firstServices = [
  {
    name: "CVs and letters",
    detail: "Application letters, formal letters and request letters, written with you and checked before delivery.",
  },
  {
    name: "Document preparation",
    detail: "Typing, formatting, scanning and conversion to PDF, with optional printing or delivery.",
  },
  {
    name: "Guided registrations",
    detail: "Help with school, NERD and NYSC portals. Some steps need your own records or your presence, and each service will say which.",
  },
];

export default function Home() {
  return (
    <PageShell>
      <div className="grid items-center gap-10 md:grid-cols-[1.15fr_0.85fr]">
        <section>
          <h1 className="max-w-[18ch] text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">
            Online tasks, handled with a team that guides you.
          </h1>
          <p className="mt-5 max-w-[52ch] text-lg leading-relaxed text-muted">
            Olutech Cyberworld DigitalHub helps students and working professionals get CVs, letters,
            documents and registrations done, without a trip to a cyber cafe.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              href="/signin"
              className="rounded-md bg-signal px-5 py-3 text-base font-medium text-on-signal hover:opacity-90"
            >
              Sign in to start a request
            </Link>
            <span className="text-sm text-muted">You can browse without signing in.</span>
          </div>
        </section>

        <aside aria-label="Example of a request reference" className="relative">
          <div className="relative rounded-xl border border-line bg-surface p-6">
            <span aria-hidden className="absolute -left-2.5 top-[62%] size-5 rounded-full border border-line bg-paper" />
            <span aria-hidden className="absolute -right-2.5 top-[62%] size-5 rounded-full border border-line bg-paper" />
            <p className="text-sm text-muted">Example request</p>
            <p className="mt-2 font-mono text-3xl font-semibold tracking-wider">DH-7K4M2</p>
            <p className="mt-1 text-sm text-muted">Every request gets a short reference like this.</p>
            <div className="mt-[4.25rem] border-t border-dashed border-line pt-4">
              <p className="text-sm font-medium">Status: awaiting payment confirmation</p>
              <p className="mt-1 text-sm text-muted">Work starts after your payment is confirmed.</p>
            </div>
          </div>
        </aside>
      </div>

      <section className="mt-16" aria-labelledby="first-services">
        <h2 id="first-services" className="text-xl font-semibold tracking-tight">
          First services, opening in stages
        </h2>
        <ul className="mt-5 grid gap-4 sm:grid-cols-3">
          {firstServices.map((s) => (
            <li key={s.name} className="rounded-xl border border-line bg-surface p-5">
              <h3 className="font-medium">{s.name}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{s.detail}</p>
            </li>
          ))}
        </ul>
      </section>
    </PageShell>
  );
}
