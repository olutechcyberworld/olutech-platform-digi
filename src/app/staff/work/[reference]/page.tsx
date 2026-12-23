import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/staff/action-form";
import { TableSkeleton } from "@/components/skeletons";
import { StaffShell } from "@/components/staff-shell";
import { StatusBadge } from "@/components/status-badge";
import { formatLagos } from "@/lib/dates";
import { loadTicketDetail, type TicketDetail } from "@/lib/documents/db";
import { formatBytes } from "@/lib/files/format";
import { loadTicketService, type TicketService } from "@/lib/services/ticket-service";
import { requireStaff } from "@/lib/staff/context";
import { statusLabel } from "@/lib/status";
import { staffErrorMessage } from "@/lib/staff/messages";
import { StaffDbError } from "@/lib/staff/payments-db";
import { DONE_MESSAGES } from "@/lib/staff/work-text";
import { createAdminClient } from "@/lib/supabase/admin";
import { turnaroundDue } from "@/lib/workflow/definition";
import { removeDeliverableAction, sendDeliveryAction, uploadDeliverableAction } from "../actions";
import { RevealPanel } from "./reveal-panel";

export const metadata: Metadata = { title: "Request", robots: { index: false } };
type Params = Promise<{ reference: string }>;
type SearchParams = Promise<{ done?: string }>;

const field = "field";
const showValue = (v: unknown) => (typeof v === "string" ? v : Array.isArray(v) ? v.join(", ") : v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

async function Content({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { reference } = await params;
  const { done } = await searchParams;
  const { supabase } = await requireStaff();

  let detail: TicketDetail;
  try {
    detail = await loadTicketDetail(supabase, reference);
  } catch (error) {
    return <p role="alert" className="notice">{staffErrorMessage(error instanceof StaffDbError ? error.key : null)}</p>;
  }
  const t = detail.ticket;

  // Labels and the promised turnaround come from the ticket's own pinned version. If they cannot load, the page still works.
  let service: TicketService | null = null;
  try {
    service = await loadTicketService(createAdminClient(), t.id, t.version_id);
  } catch {
    console.error("staff ticket page: could not load the service details");
  }
  const labels = service?.labels ?? {};
  const { data: expressLine } = await createAdminClient()
    .from("price_lines").select("id, tickets!inner(reference)").eq("price_key", "express").eq("tickets.reference", reference).limit(1);
  const express = Boolean(expressLine?.length);
  const due = service?.workflow && t.paid_at ? turnaroundDue(service.workflow, new Date(t.paid_at), express) : null;
  const inWork = t.status === "in_progress" && (t.stage === "paid" || t.stage === "revision");
  const uploads = detail.documents.filter((d) => d.kind === "upload");
  const deliverables = detail.documents.filter((d) => d.kind === "deliverable");
  const lastRevision = [...detail.events].reverse().find((e) => e.type === "revision_requested");

  return (
    <>
      {done && DONE_MESSAGES[done] && <p role="status" className="mb-6 notice">{DONE_MESSAGES[done]}</p>}

      <p className="font-mono text-2xl font-semibold tracking-wider">{t.reference}</p>
      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">{t.service_slug}<StatusBadge status={t.status}>{statusLabel(t.status)}</StatusBadge>{t.stage && <span>stage: {t.stage}</span>}{t.is_test && <span className="chip">test</span>}</p>
      <dl className="mt-4 grid max-w-3xl gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
        {express && <div><dt className="text-muted">Priority</dt><dd className="font-semibold">EXPRESS</dd></div>}
        {t.paid_at && <div><dt className="text-muted">Payment confirmed</dt><dd>{formatLagos(t.paid_at)}</dd></div>}
        {due && <div><dt className="text-muted">First delivery due (working days)</dt><dd>{formatLagos(due.toISOString())}</dd></div>}
        {t.delivered_at && <div><dt className="text-muted">Last sent</dt><dd>{formatLagos(t.delivered_at)}</dd></div>}
        {t.purge_due_at && <div><dt className="text-muted">Files deleted from the platform on</dt><dd>{formatLagos(t.purge_due_at)}</dd></div>}
        <div><dt className="text-muted">Changes used</dt><dd>{t.revisions_used} of {t.revisions_allowed}</dd></div>
        <div><dt className="text-muted">Customer language</dt><dd>{t.language}</dd></div>
      </dl>

      {lastRevision && inWork && t.stage === "revision" && (
        <section className="mt-8 max-w-2xl card border-ink p-5">
          <h2 className="section-title">The customer asked for a change</h2>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm">{showValue(lastRevision.payload.note)}</p>
        </section>
      )}

      <section className="mt-8 max-w-2xl">
        <h2 className="section-title">What the customer told us</h2>
        <dl className="mt-3 divide-y divide-line text-sm">
          {Object.entries(detail.answers).map(([key, value]) => (
            <div key={key} className="grid gap-1 py-2 sm:grid-cols-[14rem_1fr]"><dt className="text-muted">{labels[`field.${key}`] ?? key.replaceAll("_", " ")}</dt><dd className="whitespace-pre-wrap break-words">{showValue(value)}</dd></div>
          ))}
        </dl>
      </section>

      <section className="mt-8 max-w-2xl card p-5">
        <h2 className="section-title">Personal details</h2>
        <div className="mt-3"><RevealPanel reference={t.reference} fields={detail.sensitive_fields} /></div>
      </section>

      <section className="mt-8 max-w-2xl">
        <h2 className="section-title">Files from the customer</h2>
        {uploads.length === 0 ? <p className="mt-2 text-sm text-muted">Nothing uploaded.</p> : (
          <ul className="mt-2 divide-y divide-line text-sm">
            {uploads.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>{labels[`field.${d.field_key}`] ?? d.field_key}: <span className="break-all">{d.filename}</span> <span className="text-muted">({formatBytes(d.size_bytes ?? 0)})</span></span>
                <Link href={`/staff/files/${d.id}`} prefetch={false} className="underline">Download</Link>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-sm text-muted">Downloads are logged. Work on a designated work PC, in a folder named by the reference only, and clear it when the deletion task comes up.</p>
      </section>

      <section className="mt-8 max-w-2xl card p-5">
        <h2 className="section-title">Deliverables to send</h2>
        {deliverables.length === 0 ? <p className="mt-2 text-sm text-muted">None yet.</p> : (
          <ul className="mt-2 divide-y divide-line text-sm">
            {deliverables.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="break-all">{d.filename} <span className="text-muted">({formatBytes(d.size_bytes ?? 0)})</span></span>
                <span className="flex items-center gap-4">
                  <Link href={`/staff/files/${d.id}`} prefetch={false} className="underline">Download</Link>
                  {inWork && (
                    <ActionForm action={removeDeliverableAction} submitLabel="Remove" pendingLabel="Removing…" className="inline" buttonClassName="text-sm underline hover:no-underline">
                      <input type="hidden" name="reference" value={t.reference} />
                      <input type="hidden" name="documentId" value={d.id} />
                    </ActionForm>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}

        {inWork ? (
          <>
            <ActionForm action={uploadDeliverableAction} submitLabel="Add file" pendingLabel="Uploading…" className="mt-5">
              <input type="hidden" name="reference" value={t.reference} />
              <input type="hidden" name="ticketId" value={t.id} />
              <label htmlFor="file" className="block text-sm">Finished document (PDF or Word, 15 MB at most, up to five files, 20 MB together)</label>
              <input id="file" name="file" type="file" accept=".pdf,.doc,.docx,application/pdf" className={field} />
            </ActionForm>
            {deliverables.length > 0 && (
              <ActionForm action={sendDeliveryAction} submitLabel="Send to customer" pendingLabel="Sending…" className="mt-6 border-t border-line pt-5">
                <input type="hidden" name="reference" value={t.reference} />
                <input type="hidden" name="ticketId" value={t.id} />
                <p className="text-sm text-muted">This emails every file above to the customer&rsquo;s verified address, then starts their deletion clock. Check each file first.</p>
              </ActionForm>
            )}
          </>
        ) : (
          <p className="mt-3 text-sm text-muted">{t.status === "delivered" ? "Sent. Waiting for the customer." : "This request is not with the operator now, so files cannot be changed."}</p>
        )}
      </section>

      <section className="mt-8 max-w-2xl">
        <h2 className="section-title">Timeline</h2>
        <ul className="mt-2 divide-y divide-line text-sm">
          {[...detail.events].reverse().map((e, i) => (
            <li key={i} className="flex justify-between gap-4 py-2"><span>{e.type.replaceAll("_", " ")} <span className="text-muted">({e.actor})</span></span><span className="text-muted">{formatLagos(e.at)}</span></li>
          ))}
        </ul>
      </section>
    </>
  );
}

export default function WorkTicketPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  return (
    <StaffShell signedIn>
      <p className="mb-2 text-sm"><Link href="/staff/work" className="underline">All work</Link></p>
      <h1 className="mb-4 page-title">Request</h1>
      <Suspense fallback={<TableSkeleton />}>
        <Content params={params} searchParams={searchParams} />
      </Suspense>
    </StaffShell>
  );
}
