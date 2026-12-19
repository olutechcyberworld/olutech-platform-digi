import type { Metadata } from "next";
import { DoorSite } from "@/components/door-site";
import { PageShell } from "@/components/page-shell";
import { getMessages } from "@/lib/i18n";
import { doorUrl, siteEnv } from "@/lib/sites";

const site = getMessages().doorSites.research;

export function generateMetadata(): Metadata {
  const canonical = doorUrl("research", siteEnv());
  return { title: site.metaTitle, description: site.metaDescription, alternates: canonical.startsWith("https://") ? { canonical } : undefined };
}

export default function Page() {
  return (
    <PageShell bleed>
      <DoorSite door="research" />
    </PageShell>
  );
}
