import { BRAND } from "@/lib/brand";
import { PageShell } from "@/components/page-shell";

export function LegalPage({ title, sections }: { title: string; sections: [string, string[]][] }) {
  return (
    <PageShell>
      <h1 className="page-title">{title}</h1>
      <p className="mt-2 text-sm text-muted">{BRAND.name} is a service of {BRAND.parent}, a trading name of {BRAND.entity}. Last updated 21 December 2026.</p>
      {sections.map(([heading, paragraphs]) => (
        <section key={heading} className="mt-8 max-w-[65ch]">
          <h2 className="text-lg font-semibold">{heading}</h2>
          {paragraphs.map((p) => <p key={p} className="mt-3 text-muted">{p}</p>)}
        </section>
      ))}
      <p className="mt-8 max-w-[65ch]">Questions and requests: <a className="link" href="mailto:support@olutechworld.com">support@olutechworld.com</a></p>
    </PageShell>
  );
}
