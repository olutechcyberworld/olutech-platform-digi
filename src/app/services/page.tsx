import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageShell } from "@/components/page-shell";
import { getMessages } from "@/lib/i18n";
import { listLiveServices } from "@/lib/services/catalogue";

export const metadata: Metadata = { title: "Services" };

async function Directory() {
  await connection();
  const m = getMessages().services;
  const services = await listLiveServices();
  if (services.length === 0) return <p className="mt-6 rounded-md border border-line bg-surface px-4 py-3 text-sm">{m.directoryEmpty}</p>;
  return (
    <ul className="mt-6 grid gap-4 sm:grid-cols-2">
      {services.map((s) => (
        <li key={s.slug}>
          <Link href={`/services/${s.slug}`} className="block rounded-xl border border-line bg-surface p-6 hover:border-ink">
            <span className="text-lg font-semibold">{s.name}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function ServicesPage() {
  const m = getMessages().services;
  return (
    <PageShell>
      <h1 className="text-3xl font-semibold tracking-tight">{m.directoryTitle}</h1>
      <p className="mt-2 max-w-[60ch] text-muted">{m.directoryIntro}</p>
      <Suspense fallback={<p className="mt-6 text-muted">Loading…</p>}>
        <Directory />
      </Suspense>
    </PageShell>
  );
}
