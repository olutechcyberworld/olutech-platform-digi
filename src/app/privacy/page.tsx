import type { Metadata } from "next";
import { PageShell } from "@/components/page-shell";

export const metadata: Metadata = { title: "Privacy notice" };

export default function Page() {
  return (
    <PageShell>
      <h1 className="page-title">Privacy notice</h1>
      <p className="mt-4 max-w-[60ch] notice">
        Draft placeholder. This page has not been reviewed by a legal adviser and will be replaced before any service opens.
      </p>
      <p className="mt-6 max-w-[60ch] text-muted">
        The final privacy notice will say, in plain language and in your preferred language, what we collect,
        why we collect it, who can see it and when it is deleted.
      </p>
    </PageShell>
  );
}
