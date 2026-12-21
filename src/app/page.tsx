import type { Metadata } from "next";
import { CafeSite } from "@/components/cafe-site";
import { PageShell } from "@/components/page-shell";
import { getMessages } from "@/lib/i18n";

const site = getMessages().cafeSite;

/** The address search engines should treat as this page's own, when the site address is a real https one. */
export function generateMetadata(): Metadata {
  const base = process.env.NEXT_PUBLIC_SITE_URL;
  let canonical: string | undefined;
  try {
    if (base?.startsWith("https://")) canonical = `${new URL(base).origin}/`;
  } catch {
    canonical = undefined;
  }
  return { title: site.metaTitle, description: site.metaDescription, alternates: canonical ? { canonical } : undefined };
}

export default function Home() {
  return (
    <PageShell bleed>
      <CafeSite />
    </PageShell>
  );
}
