import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { PageShell } from "@/components/page-shell";
import { ServiceCards } from "@/components/service-cards";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { getMessages } from "@/lib/i18n";
import { listCatalogue, listPreviewServices } from "@/lib/services/catalogue";

export const metadata: Metadata = { title: getMessages().cafeSite.listHeading };

export default async function ServicesPage({ searchParams }: { searchParams: Promise<{ q?: string; c?: string }> }) {
  await connection();
  const m = getMessages();
  const t = m.cafeSite;
  const params = await searchParams;
  const q = String(params.q ?? "").trim().slice(0, 60);
  const c = String(params.c ?? "");
  const all = await listCatalogue();
  const categories = [...new Set(all.map((s) => s.category).filter(Boolean))].sort();
  const shown = all.filter((s) => (!c || s.category === c) && `${s.name} ${s.category}`.toLowerCase().includes(q.toLowerCase()));
  // Drafts are listed for test accounts only, so they can be tried end to end.
  const { customer } = await getCurrentCustomer();
  const drafts = customer?.is_test === true ? await listPreviewServices() : [];
  return (
    <PageShell>
      <h1 className="page-title">{t.listHeading}</h1>
      <form action="/services" role="search" className="mt-6 flex max-w-xl gap-2">
        <input name="q" type="search" defaultValue={q} aria-label={t.searchLabel} placeholder={t.searchHint} className="field min-w-0 flex-1" />
        <button type="submit" className="btn btn-primary press">{t.search}</button>
      </form>
      {categories.length > 1 && (
        <nav aria-label={t.listHeading} className="mt-4 flex flex-wrap gap-2">
          {["", ...categories].map((name) => (
            <Link key={name} href={name ? `/services?c=${encodeURIComponent(name)}` : "/services"} aria-current={c === name ? "page" : undefined} className={`btn press ${c === name ? "btn-primary" : "btn-secondary"}`}>
              {name || t.allFilter}
            </Link>
          ))}
        </nav>
      )}
      {all.length > 0 && shown.length === 0 ? <p className="mt-6 text-muted">{t.noMatch}</p> : <ServiceCards items={shown} />}
      {drafts.length > 0 && (
        <section className="mt-10">
          <h2 className="font-display text-xl font-bold">{m.cafe.testHeading}</h2>
          <ul className="mt-3 grid gap-2">
            {drafts.map((s) => (
              <li key={s.slug}><Link href={`/services/${s.slug}`} className="link">{s.name}</Link> <span className="text-sm text-muted">{m.cafe.testNotOpen}</span></li>
            ))}
          </ul>
        </section>
      )}
    </PageShell>
  );
}
