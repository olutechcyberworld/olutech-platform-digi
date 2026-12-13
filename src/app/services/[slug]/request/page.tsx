import type { Metadata } from "next";
import { Suspense } from "react";
import { NotYetOpen } from "@/components/not-yet-open";
import { PageShell } from "@/components/page-shell";
import { RequestForm } from "@/components/request-form";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { getPublicEnv } from "@/lib/env/public";
import { getMessages } from "@/lib/i18n";
import { loadService } from "@/lib/services/catalogue";
import { resolveText } from "@/lib/services/translations";

export const metadata: Metadata = { title: "Your request", robots: { index: false } };
type Params = Promise<{ slug: string }>;

async function RequestContent({ params }: { params: Params }) {
  const { slug } = await params;
  const m = getMessages().services;
  const { user, customer } = await getCurrentCustomer();
  const service = await loadService(slug, { preview: customer?.is_test === true });
  if (!service) return <NotYetOpen contactEmail={getPublicEnv().NEXT_PUBLIC_CONTACT_EMAIL} />;

  const { translations } = service.version;
  const name = resolveText(translations, "en", "labels", "service.name")?.text ?? slug;
  const scopeStatement = translations.en?.scopeStatement;
  const noticeSummary = resolveText(translations, "en", "messages", "notice.summary")?.text;
  if (!scopeStatement || !noticeSummary) return <NotYetOpen contactEmail={getPublicEnv().NEXT_PUBLIC_CONTACT_EMAIL} />;

  return (
    <>
      {!service.live && <p role="note" className="mb-6 rounded-md border border-line bg-surface px-4 py-3 text-sm">{m.previewBanner}</p>}
      <h1 className="text-3xl font-semibold tracking-tight">{name}</h1>
      <div className="mt-6">
        <RequestForm
          slug={slug}
          versionId={service.version.id}
          language="en"
          form={service.form}
          rules={service.rules}
          prices={service.prices}
          translations={translations}
          signedIn={user !== null}
          scopeStatement={scopeStatement}
          noticeSummary={noticeSummary}
        />
      </div>
    </>
  );
}

export default function RequestPage({ params }: { params: Params }) {
  return (
    <PageShell>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <RequestContent params={params} />
      </Suspense>
    </PageShell>
  );
}
