import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageShell } from "@/components/page-shell";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { formatLagos, toLagosInput } from "@/lib/dates";
import { maskEmail } from "@/lib/delivery/mask";
import { revisionsAllowed } from "@/lib/documents/db";
import { describeAccept, formatBytes } from "@/lib/files/format";
import { getMessages } from "@/lib/i18n";
import { fill } from "@/lib/i18n/fill";
import { formatMinor, minorToNairaInput } from "@/lib/money";
import { bankDetailsFromConfig } from "@/lib/payments/bank-details";
import { fileQuestions, loadTicketService, type FileQuestion, type TicketService } from "@/lib/services/ticket-service";
import { createAdminClient } from "@/lib/supabase/admin";
import { turnaroundDue } from "@/lib/workflow/definition";
import { ClaimForm } from "./claim-form";
import { ConfirmForm, RemoveButton, RevisionForm, UploadForm } from "./files-forms";
import { RefundForm, WithdrawButton } from "./settlement-forms";

export const metadata: Metadata = { title: "Your request", robots: { index: false } };
type Params = Promise<{ reference: string }>;

type Payment = {
  id: string; reference: string; amount_expected_minor: number; amount_received_minor: number | null; settle_by: string | null; topup_claimed_at: string | null; currency: string; status: string; expires_at: string | null; payment_method_id: string;
  amount_claimed_minor: number | null; claimed_paid_at: string | null; sender_name: string | null; confirmed_at: string | null;
};
type DocRow = { id: string; kind: string; field_key: string | null; original_filename: string | null; size_bytes: number | null; deleted_at: string | null };
type Line = { description: string; quantity: number; amount_minor: number; currency: string };

async function RequestStatus({ params }: { params: Params }) {
  const { reference } = await params;
  if (!/^[A-Za-z0-9-]{4,24}$/.test(reference)) notFound();
  const m = getMessages().services.request;

  const { supabase, user } = await getCurrentCustomer();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/account/requests/${reference}`)}`);

  // Row-level security returns only this customer's own ticket, so a guessed reference shows nothing.
  const { data: ticket } = await supabase
    .from("tickets")
    .select("id, reference, status, current_stage, is_test, created_at, summary, service_version_id, delivered_at, purge_due_at, purged_at, revisions_used, payments(id, reference, amount_expected_minor, amount_received_minor, settle_by, topup_claimed_at, currency, status, expires_at, payment_method_id, amount_claimed_minor, claimed_paid_at, sender_name, confirmed_at), price_lines(description, quantity, amount_minor, currency), documents(id, kind, field_key, original_filename, size_bytes, deleted_at)")
    .eq("reference", reference)
    .maybeSingle();
  if (!ticket) notFound();

  const payment = (ticket.payments as Payment[] | null)?.[0];
  const lines = (ticket.price_lines as Line[] | null) ?? [];

  const purged = Boolean(ticket.purged_at);
  const uploads = ((ticket.documents as DocRow[] | null) ?? []).filter((d) => d.kind === "upload" && !d.deleted_at);
  const stage = String(ticket.current_stage ?? "");
  const uploadsOpen = ticket.status === "awaiting_payment" || (ticket.status === "in_progress" && (stage === "paid" || stage === "revision"));

  // What the customer was asked to upload, the workflow's promise, the revisions left and where the files are sent.
  // Any failure here must not take the whole page down, so the page shows what it can.
  let service: TicketService | null = null;
  let questions: FileQuestion[] = [];
  let remaining = 0;
  let sentTo: string | null = null;
  if (!purged && ticket.service_version_id) {
    try {
      const admin = createAdminClient();
      service = await loadTicketService(admin, ticket.id, ticket.service_version_id);
      questions = fileQuestions(service.form, service.plainAnswers, service.labels);
      if (ticket.status === "delivered") remaining = Math.max(0, (await revisionsAllowed(admin, ticket.id)) - Number(ticket.revisions_used));
      const { data: me } = await supabase.from("customers").select("email").maybeSingle();
      sentTo = maskEmail(me?.email);
    } catch {
      console.error("request page: could not load the service details");
    }
  }
  const missingRequired = questions.filter((q) => q.required && !uploads.some((u) => u.field_key === q.key)).map((q) => q.label);
  const confirmedAt = payment?.confirmed_at ? new Date(payment.confirmed_at) : null;
  const expected = service?.workflow && confirmedAt ? turnaroundDue(service.workflow, confirmedAt) : null;
  const to = sentTo ?? "your email address";
  const d = getMessages().services.request.delivery;
  const f = getMessages().services.request.files;

  // An underpayment can be settled two ways. Whether a refund is already asked for decides which screen is shown.
  let refundOpen = false;
  if (payment?.status === "underpaid") {
    try {
      const { data: refund } = await createAdminClient().from("refunds").select("status").eq("payment_id", payment.id).in("status", ["requested", "approved"]).maybeSingle();
      refundOpen = Boolean(refund);
    } catch {
      console.error("request page: could not read the refund state");
    }
  }
  const received = Number(payment?.amount_received_minor ?? 0);
  const shortfall = payment ? Math.max(0, Number(payment.amount_expected_minor) - received) : 0;
  // A request the scheduled job has closed can no longer be settled, even in the short time before its data is deleted.
  const closedUnsettled = payment?.status === "underpaid" && ticket.status === "expired";
  const topUpOpen = payment?.status === "underpaid" && !refundOpen && !closedUnsettled;
  const s = getMessages().services.request.settle;

  // Bank details are readable only by the server layer. They are shown for this customer's own unpaid request, and only when complete.
  let bank = null;
  const awaitingMoney = payment?.status === "pending" || payment?.status === "awaiting_confirmation";
  if (payment && (awaitingMoney || topUpOpen)) {
    const { data: method } = await createAdminClient().from("payment_methods").select("active, config").eq("id", payment.payment_method_id).maybeSingle();
    bank = method?.active ? bankDetailsFromConfig(method.config) : null;
  }

  return (
    <>
      <p className="text-muted">{m.reference}: <span className="font-mono text-ink">{ticket.reference}</span></p>
      <p className="mt-1 text-sm text-muted">{m.status}: {payment?.status === "pending" ? m.awaitingPayment : payment?.status === "awaiting_confirmation" ? m.checkingPayment : String(ticket.status).replaceAll("_", " ")}</p>

      {lines.length > 0 && (
        <section className="mt-8">
          <h2 className="text-lg font-semibold">{m.linesHeading}</h2>
          <ul className="mt-2 max-w-md divide-y divide-line text-sm">
            {lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-4 py-2">
                <span>{l.description}{l.quantity > 1 ? ` × ${l.quantity}` : ""}</span>
                <span>{formatMinor(Number(l.amount_minor), l.currency)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {payment && payment.status === "underpaid" && (
        <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{s.heading}</h2>
          <p className="mt-2 text-sm">{fill(s.summary, { received: formatMinor(received, payment.currency), due: formatMinor(Number(payment.amount_expected_minor), payment.currency), shortfall: formatMinor(shortfall, payment.currency) })}</p>
          {topUpOpen && payment.settle_by && <p className="mt-2 text-sm text-muted">{fill(s.chooseBy, { date: formatLagos(payment.settle_by) })}</p>}
        </section>
      )}

      {payment && (awaitingMoney || topUpOpen) && (
        <section className="mt-8 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{topUpOpen ? s.topUpHeading : m.payHeading}</h2>
          {topUpOpen && <p className="mt-2 text-sm text-muted">{fill(s.topUpIntro, { shortfall: formatMinor(shortfall, payment.currency) })}</p>}
          <dl className="mt-4 space-y-3 text-sm">
            <div><dt className="text-muted">{m.payAmount}</dt><dd className="text-xl font-semibold">{formatMinor(topUpOpen ? shortfall : Number(payment.amount_expected_minor), payment.currency)}</dd></div>
            <div><dt className="text-muted">{m.payReference}</dt><dd className="font-mono text-base">{payment.reference}</dd><dd className="mt-1 text-muted">{m.payReferenceHelp}</dd></div>
            {payment.expires_at && payment.status === "pending" && <div><dt className="text-muted">{m.payBy}</dt><dd>{formatLagos(payment.expires_at)}</dd></div>}
            {bank && (
              <>
                <div><dt className="text-muted">{m.bankName}</dt><dd>{bank.bankName}</dd></div>
                <div><dt className="text-muted">{m.accountName}</dt><dd>{bank.accountName}</dd></div>
                <div><dt className="text-muted">{m.accountNumber}</dt><dd className="font-mono text-base">{bank.accountNumber}</dd></div>
              </>
            )}
          </dl>
          {!bank && <p role="note" className="mt-4 rounded-md border border-line px-3 py-2 text-sm">{ticket.is_test ? m.testNotice : m.noDetails}</p>}
          {bank && <p className="mt-4 text-sm text-muted">{m.confirmNote}</p>}
        </section>
      )}

      {payment && payment.status === "pending" && (
        <section className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{m.claim.heading}</h2>
          <p className="mt-2 text-sm text-muted">{m.claim.intro}</p>
          <ClaimForm reference={ticket.reference} updating={false} defaults={{ senderName: "", amount: minorToNairaInput(Number(payment.amount_expected_minor)), transferredAt: "" }} />
        </section>
      )}

      {payment && payment.status === "awaiting_confirmation" && (
        <section className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{m.claim.awaitingHeading}</h2>
          <p className="mt-2 text-sm text-muted">{m.claim.awaitingBody}</p>
          <h3 className="mt-5 text-base font-semibold">{m.claim.sentHeading}</h3>
          <p className="mt-1 text-sm text-muted">{m.claim.sentNote}</p>
          <ClaimForm
            reference={ticket.reference}
            updating
            defaults={{
              senderName: payment.sender_name ?? "",
              amount: payment.amount_claimed_minor ? minorToNairaInput(Number(payment.amount_claimed_minor)) : "",
              transferredAt: payment.claimed_paid_at ? toLagosInput(payment.claimed_paid_at) : "",
            }}
          />
        </section>
      )}

      {payment && topUpOpen && !payment.topup_claimed_at && (
        <section className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{m.claim.heading}</h2>
          <p className="mt-2 text-sm text-muted">{m.claim.intro}</p>
          <ClaimForm reference={ticket.reference} updating={false} topUp defaults={{ senderName: "", amount: minorToNairaInput(shortfall), transferredAt: "" }} />
        </section>
      )}

      {payment && topUpOpen && payment.topup_claimed_at && (
        <section className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{s.topUpAwaitingHeading}</h2>
          <p className="mt-2 text-sm text-muted">{s.topUpAwaitingBody}</p>
          <h3 className="mt-5 text-base font-semibold">{m.claim.sentHeading}</h3>
          <p className="mt-1 text-sm text-muted">{m.claim.sentNote}</p>
          <ClaimForm
            reference={ticket.reference}
            updating
            topUp
            defaults={{
              senderName: payment.sender_name ?? "",
              amount: payment.amount_claimed_minor ? minorToNairaInput(Number(payment.amount_claimed_minor)) : "",
              transferredAt: payment.claimed_paid_at ? toLagosInput(payment.claimed_paid_at) : "",
            }}
          />
        </section>
      )}

      {payment && topUpOpen && (
        <section className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{s.refundHeading}</h2>
          <p className="mt-2 text-sm text-muted">{fill(s.refundIntro, { received: formatMinor(received, payment.currency) })}</p>
          <RefundForm reference={ticket.reference} />
        </section>
      )}

      {payment && payment.status === "underpaid" && refundOpen && (
        <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{s.requestedHeading}</h2>
          <p className="mt-2 text-sm">{fill(s.requestedBody, { amount: formatMinor(received, payment.currency) })}</p>
          <p className="mt-2 text-sm text-muted">{s.changedMind}</p>
          <WithdrawButton reference={ticket.reference} />
        </section>
      )}

      {payment && payment.status === "refunded" && (
        <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{s.refundedHeading}</h2>
          <p className="mt-2 text-sm">{fill(s.refundedBody, { amount: formatMinor(received, payment.currency) })}</p>
        </section>
      )}

      {payment && (payment.status === "paid" || payment.status === "overpaid") && (
        <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{m.claim.paidHeading}</h2>
          <p className="mt-2 text-sm">{m.claim.paidBody}</p>
          {payment.status === "overpaid" && <p className="mt-2 text-sm text-muted">{m.claim.overpaidBody}</p>}
        </section>
      )}

      {payment && closedUnsettled && (
        <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{s.closedHeading}</h2>
          <p className="mt-2 text-sm">{s.closedBody}</p>
        </section>
      )}

      {payment && payment.status === "expired" && (
        <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{m.claim.expiredHeading}</h2>
          <p className="mt-2 text-sm">{m.claim.expiredBody}</p>
        </section>
      )}

      {purged && (
        <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{d.purgedHeading}</h2>
          <p className="mt-2 text-sm">{d.purgedBody}</p>
        </section>
      )}

      {!purged && questions.length > 0 && (uploadsOpen || uploads.length > 0) && (
        <section className="mt-8 max-w-xl rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{f.heading}</h2>
          {uploadsOpen ? <p className="mt-2 text-sm text-muted">{f.intro}</p> : <p className="mt-2 text-sm text-muted">{f.closed}</p>}
          <ul className="mt-4 space-y-6">
            {questions.map((q) => {
              const mine = uploads.filter((u) => u.field_key === q.key);
              return (
                <li key={q.key}>
                  <p className="font-medium">{q.label} <span className="text-sm font-normal text-muted">({q.required ? f.required : f.optional})</span></p>
                  <p className="text-sm text-muted">{fill(f.limits, { types: describeAccept(q.accept), size: formatBytes(q.maxBytes) })}</p>
                  {mine.length === 0 ? (
                    <p className="mt-2 text-sm text-muted">{f.nothingYet}</p>
                  ) : (
                    <ul className="mt-2 divide-y divide-line text-sm">
                      {mine.map((u) => (
                        <li key={u.id} className="flex items-center justify-between gap-3 py-2">
                          <span className="break-all">{u.original_filename} <span className="text-muted">({formatBytes(Number(u.size_bytes ?? 0))})</span></span>
                          {uploadsOpen && <RemoveButton reference={ticket.reference} documentId={u.id} filename={u.original_filename ?? ""} />}
                        </li>
                      ))}
                    </ul>
                  )}
                  {uploadsOpen && mine.length < q.maxFiles && <UploadForm key={`${q.key}-${mine.length}`} reference={ticket.reference} fieldKey={q.key} accept={q.accept} disabled={false} />}
                </li>
              );
            })}
          </ul>
          {uploadsOpen && missingRequired.length > 0 && <p className="mt-5 text-sm">{fill(f.stillNeeded, { names: missingRequired.join(", ") })}</p>}
        </section>
      )}

      {!purged && ticket.status === "in_progress" && stage === "paid" && (
        <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{d.workingHeading}</h2>
          <p className="mt-2 text-sm">{fill(d.workingBody, { email: to })}</p>
          {expected && <p className="mt-2 text-sm text-muted">{fill(d.expected, { date: formatLagos(expected.toISOString()) })}</p>}
        </section>
      )}

      {!purged && ticket.status === "in_progress" && stage === "revision" && (
        <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{d.revisionHeading}</h2>
          <p className="mt-2 text-sm">{fill(d.revisionBody, { email: to })}</p>
        </section>
      )}

      {!purged && ticket.status === "delivered" && (
        <>
          <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
            <h2 className="text-lg font-semibold">{d.sentHeading}</h2>
            <p className="mt-2 text-sm">{fill(d.sentBody, { email: to })}</p>
            {ticket.purge_due_at && <p className="mt-2 text-sm text-muted">{fill(d.deleteOn, { date: formatLagos(ticket.purge_due_at) })}</p>}
          </section>
          <section className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
            <h2 className="text-lg font-semibold">{d.changeHeading}</h2>
            <RevisionForm reference={ticket.reference} remaining={remaining} />
          </section>
          <section className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
            <h2 className="text-lg font-semibold">{d.confirmHeading}</h2>
            <ConfirmForm reference={ticket.reference} />
          </section>
        </>
      )}

      {!purged && ticket.status === "completed" && (
        <section role="status" className="mt-6 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{d.doneHeading}</h2>
          {ticket.purge_due_at && <p className="mt-2 text-sm">{fill(d.doneBody, { date: formatLagos(ticket.purge_due_at) })}</p>}
        </section>
      )}
    </>
  );
}

export default function RequestStatusPage({ params }: { params: Params }) {
  const m = getMessages().services.request;
  return (
    <PageShell>
      <h1 className="text-3xl font-semibold tracking-tight">{m.title}</h1>
      <div className="mt-2">
        <Suspense fallback={<p className="text-muted">Loading…</p>}>
          <RequestStatus params={params} />
        </Suspense>
      </div>
    </PageShell>
  );
}
