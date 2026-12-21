import type { Metadata } from "next";
import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";
import { PageShell } from "@/components/page-shell";
import { getMessages } from "@/lib/i18n";

export const metadata: Metadata = { title: getMessages().notFound.title, robots: { index: false } };

/**
 * Anything that does not exist, anywhere on the site. A friendly page that points home, not an automatic redirect: a redirect
 * would hide a mistyped address from the person who made it, and a page that really is missing should say so (and answer 404).
 * "Home" is this site's own home page.
 */
export default function NotFound() {
  const m = getMessages();
  return (
    <PageShell>
      <section className="card mx-auto max-w-xl p-8 text-center sm:p-10">
        <div className="flex justify-center"><BrandMark height={52} /></div>
        <h1 className="mt-5 h-section">{m.notFound.title}</h1>
        <p className="mx-auto mt-3 max-w-[44ch] text-muted">{m.notFound.body}</p>
        <div className="mt-7 flex justify-center">
          <Link href="/" className="btn btn-primary press">{m.notFound.home}</Link>
        </div>
      </section>
    </PageShell>
  );
}
