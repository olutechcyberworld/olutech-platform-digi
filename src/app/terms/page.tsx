import type { Metadata } from "next";
import { PageShell } from "@/components/page-shell";

export const metadata: Metadata = { title: "Terms of use" };

export default function Page() {
  return (
    <PageShell>
      <h1 className="page-title">Terms of use</h1>
      <p className="mt-4 max-w-[60ch] notice">
        Draft placeholder. This page has not been reviewed by a legal adviser and will be replaced before any service opens.
      </p>
      <p className="mt-6 max-w-[60ch] text-muted">
        The final terms of use will say, in plain language and in your preferred language, what we collect,
        why we collect it, who can see it and when it is deleted.
      </p>
    </PageShell>
  );
}
