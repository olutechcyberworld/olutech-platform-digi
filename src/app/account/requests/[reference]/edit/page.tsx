import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageShell } from "@/components/page-shell";
import { RequestForm } from "@/components/request-form";
import { FormSkeleton } from "@/components/skeletons";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { loadEditable } from "@/lib/requests/edit";
import { loadService } from "@/lib/services/catalogue";
import { resolveText } from "@/lib/services/translations";

export const metadata: Metadata = { title: "Edit your request", robots: { index: false } };
type Params = Promise<{ reference: string }>;

async function Content({ params }: { params: Params }) {
  const { reference } = await params;
  const { customer } = await getCurrentCustomer();
  if (!customer) notFound();
  const found = await loadEditable(reference, customer.id);
  const service = found && (await loadService(found.version.serviceSlug, { preview: customer.is_test }));
  const closed = <p className="notice">This request can no longer be edited. Please contact us for help.</p>;
  if (!found || !service || service.version.id !== found.version.id) return closed;
  const { translations } = found.version;
  const values = Object.fromEntries(found.ticket.ticket_answers.filter((a) => !a.is_sensitive).map((a) => [a.field_key, a.value]));
  return (
    <>
      <p className="notice mb-6">Private details such as your NIN are not shown. Please enter them again.</p>
      <RequestForm
        slug={found.version.serviceSlug}
        versionId={found.version.id}
        language="en"
        form={service.form}
        rules={service.rules}
        prices={service.prices}
        translations={translations}
        signedIn
        scopeStatement={translations.en?.scopeStatement ?? ""}
        noticeSummary={resolveText(translations, "en", "messages", "notice.summary")?.text ?? ""}
        edit={{ reference, values }}
      />
    </>
  );
}

export default function EditPage({ params }: { params: Params }) {
  return (
    <PageShell>
      <h1 className="page-title mb-6">Edit your request</h1>
      <Suspense fallback={<FormSkeleton />}>
        <Content params={params} />
      </Suspense>
    </PageShell>
  );
}
