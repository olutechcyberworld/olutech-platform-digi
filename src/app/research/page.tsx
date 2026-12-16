import type { Metadata } from "next";
import { Suspense } from "react";
import { DoorContent } from "@/components/door-page";
import { PageShell } from "@/components/page-shell";
import { DoorSkeleton } from "@/components/skeletons";
import { doorBySlug } from "@/lib/brand";
import { getMessages } from "@/lib/i18n";

export const metadata: Metadata = { title: getMessages().doors.research.name };

export default function ResearchPage() {
  return (
    <PageShell>
      <Suspense fallback={<DoorSkeleton />}>
        <DoorContent door={doorBySlug("research")!} />
      </Suspense>
    </PageShell>
  );
}
