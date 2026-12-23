import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import Link from "next/link";
import { CopyButton } from "@/components/copy-button";
import { Icon } from "@/components/icons";
import { ProgressRail } from "@/components/progress-rail";
import { Receipt } from "@/components/receipt";
import { RequestSkeleton } from "@/components/skeletons";
import { StatusBadge } from "@/components/status-badge";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { formatLagos, toLagosInput } from "@/lib/dates";
import { maskEmail } from "@/lib/delivery/mask";
import { revisionsAllowed } from "@/lib/documents/db";
import { describeAccept, formatBytes } from "@/lib/files/format";
import { getMessages } from "@/lib/i18n";
import { fill } from "@/lib/i18n/fill";
import { formatMinor, minorToNairaInput } from "@/lib/money";
import { bankDetailsFromConfig } from "@/lib/payments/bank-details";
import { stepsFinished, trackStates, TRACK_STEPS } from "@/lib/requests/track";
import { fileQuestions, loadTicketService, type FileQuestion, type TicketService } from "@/lib/services/ticket-service";
import { statusLabel, statusTone, type StatusTone } from "@/lib/status";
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
    .select("id, reference, status, current_stage, is_test, created_at, summary, service_version_id, delivered_at, purge_due_at, purged_at, revisions_used, payments(id, reference, amount_expected_minor, amount_received_minor, settle_by, topup_claimed_at, currency, status, expires_at, payment_method_id, amount_claimed_minor, claimed_paid_at, sender_name, confirmed_at), price_lines(price_key, description, quantity, amount_minor, currency), documents(id, kind, field_key, original_filename, size_bytes, deleted_at)")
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
  // The edit page itself refuses once a staff member holds the request.
  const editable = ticket.status === "awaiting_payment";
  const expected = service?.workflow && confirmedAt ? turnaroundDue(service.workflow, confirmedAt, ticket.price_lines.some((l: { price_key?: string | null }) => l.price_key === "express")) : null;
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

  // The headline words are the customer's own: waiting for payment, or checking it, before the plain ticket status.
  const headline = payment?.status === "pending" ? m.awaitingPayment : payment?.status === "awaiting_confirmation" ? m.checkingPayment : statusLabel(String(ticket.status));
  const headlineTone: StatusTone = payment?.status === "underpaid" ? "warn" : statusTone(payment?.status === "pending" || payment?.status === "awaiting_confirmation" ? "pending" : String(ticket.status));
  const finished = stepsFinished({ ticketStatus: String(ticket.status), paymentStatus: payment?.status, purged });

  const rail = finished === null ? null : TRACK_STEPS.map((key, i) => ({
    key,
    label: m.track[key],
    state: trackStates(finished)[i],
    detail: key === "preparing" && trackStates(finished)[i] === "current" && expected ? fill(d.expected, { date: formatLagos(expected.toISOString()) }) : undefined,
  }));
  const total = payment ? Number(payment.amount_expected_minor) : lines.reduce((sum, l) => sum + Number(l.amount_minor), 0);
  const currency = payment?.currency ?? lines[0]?.currency ?? "NGN";

  return (
    <>
      <Link href="/account" className="link inline-flex items-center gap-2 text-sm font-semibold text-muted hover:text-ink"><Icon name="back" size={16} />{m.yourRequests}</Link>
      <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2">
        <h1 className="font-mono text-3xl font-semibold tracking-wider sm:text-4xl">{ticket.reference}</h1>
        {editable && <Link href={`/account/requests/${ticket.reference}/edit`} className="link">Edit my details</Link>}
        <StatusBadge tone={headlineTone}>{headline}</StatusBadge>
      </div>
      <p className="mt-2 text-muted">{ticket.summary ? `${ticket.summary}. ` : ""}{fill(m.placedOn, { date: formatLagos(ticket.created_at as string) })}</p>

      {rail && (
        <div className="stack-card rise mt-8 p-6 sm:p-7">
          <ProgressRail steps={rail} label={m.track.heading} />
        </div>
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_21rem] lg:items-start lg:gap-10">
      <div className="next-step grid min-w-0 gap-6">
      {payment && payment.status === "underpaid" && (
        <section role="status" className="card p-6">
          <h2 className="section-title">{s.heading}</h2>
          <p className="mt-2 text-sm">{fill(s.summary, { received: formatMinor(received, payment.currency), due: formatMinor(Number(payment.amount_expected_minor), payment.currency), shortfall: formatMinor(shortfall, payment.currency) })}</p>
          {topUpOpen && payment.settle_by && <p className="mt-2 text-sm text-muted">{fill(s.chooseBy, { date: formatLagos(payment.settle_by) })}</p>}
        </section>
      )}

      {payment && (awaitingMoney || topUpOpen) && (
        <section className="card p-6">
          <h2 className="section-title">{topUpOpen ? s.topUpHeading : m.payHeading}</h2>
          {topUpOpen && <p className="mt-2 text-sm text-muted">{fill(s.topUpIntro, { shortfall: formatMinor(shortfall, payment.currency) })}</p>}
          <ul className="mt-5 divide-y divide-dashed divide-line text-sm">
            <li className="flex flex-wrap items-center justify-between gap-3 pb-4">
              <p><span className="block text-muted">{m.payAmount}</span><span className="block font-mono text-3xl font-semibold tabular-nums">{formatMinor(topUpOpen ? shortfall : Number(payment.amount_expected_minor), payment.currency)}</span></p>
              <CopyButton value={minorToNairaInput(topUpOpen ? shortfall : Number(payment.amount_expected_minor))} label={m.copyAmount} done={m.copied} />
            </li>
            {bank && (
              <>
                <li className="py-3"><span className="block text-muted">{m.bankName}</span><span className="block font-semibold">{bank.bankName}</span></li>
                <li className="py-3"><span className="block text-muted">{m.accountName}</span><span className="block font-semibold">{bank.accountName}</span></li>
                <li className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <p><span className="block text-muted">{m.accountNumber}</span><span className="block font-mono text-xl font-semibold tracking-wider">{bank.accountNumber}</span></p>
                  <CopyButton value={bank.accountNumber} label={m.copyNumber} done={m.copied} />
                </li>
              </>
            )}
            <li className="flex flex-wrap items-center justify-between gap-3 py-3">
              <p><span className="block text-muted">{m.payReference}</span><span className="block font-mono text-xl font-semibold tracking-wider">{payment.reference}</span><span className="mt-1 block max-w-[40ch] text-muted">{m.payReferenceHelp}</span></p>
              <CopyButton value={payment.reference} label={m.copyReference} done={m.copied} />
            </li>
            {payment.expires_at && payment.status === "pending" && <li className="pt-3"><span className="block text-muted">{m.payBy}</span><span className="block font-semibold">{formatLagos(payment.expires_at)}</span></li>}
          </ul>
          {!bank && <p role="note" className="notice mt-4">{ticket.is_test ? m.testNotice : m.noDetails}</p>}
          {bank && <p className="mt-4 text-sm text-muted">{m.confirmNote}</p>}
        </section>
      )}

      {payment && payment.status === "pending" && (
        <section className="card p-6">
          <h2 className="section-title">{m.claim.heading}</h2>
          <p className="mt-2 text-sm text-muted">{m.claim.intro}</p>
          <ClaimForm reference={ticket.reference} updating={false} defaults={{ senderName: "", amount: minorToNairaInput(Number(payment.amount_expected_minor)), transferredAt: "" }} />
        </section>
      )}

      {payment && payment.status === "awaiting_confirmation" && (
        <section className="card p-6">
          <h2 className="section-title">{m.claim.awaitingHeading}</h2>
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
        <section className="card p-6">
          <h2 className="section-title">{m.claim.heading}</h2>
          <p className="mt-2 text-sm text-muted">{m.claim.intro}</p>
          <ClaimForm reference={ticket.reference} updating={false} topUp defaults={{ senderName: "", amount: minorToNairaInput(shortfall), transferredAt: "" }} />
        </section>
      )}

      {payment && topUpOpen && payment.topup_claimed_at && (
        <section className="card p-6">
          <h2 className="section-title">{s.topUpAwaitingHeading}</h2>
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
        <section className="card p-6">
          <h2 className="section-title">{s.refundHeading}</h2>
          <p className="mt-2 text-sm text-muted">{fill(s.refundIntro, { received: formatMinor(received, payment.currency) })}</p>
          <RefundForm reference={ticket.reference} />
        </section>
      )}

      {payment && payment.status === "underpaid" && refundOpen && (
        <section role="status" className="card p-6">
          <h2 className="section-title">{s.requestedHeading}</h2>
          <p className="mt-2 text-sm">{fill(s.requestedBody, { amount: formatMinor(received, payment.currency) })}</p>
          <p className="mt-2 text-sm text-muted">{s.changedMind}</p>
          <WithdrawButton reference={ticket.reference} />
        </section>
      )}

      {payment && payment.status === "refunded" && (
        <section role="status" className="card p-6">
          <h2 className="section-title">{s.refundedHeading}</h2>
          <p className="mt-2 text-sm">{fill(s.refundedBody, { amount: formatMinor(received, payment.currency) })}</p>
        </section>
      )}

      {payment && (payment.status === "paid" || payment.status === "overpaid") && (
        <section role="status" className="card p-6">
          <h2 className="section-title">{m.claim.paidHeading}</h2>
          <p className="mt-2 text-sm">{m.claim.paidBody}</p>
          {payment.status === "overpaid" && <p className="mt-2 text-sm text-muted">{m.claim.overpaidBody}</p>}
        </section>
      )}

      {payment && closedUnsettled && (
        <section role="status" className="card p-6">
          <h2 className="section-title">{s.closedHeading}</h2>
          <p className="mt-2 text-sm">{s.closedBody}</p>
        </section>
      )}

      {payment && payment.status === "expired" && (
        <section role="status" className="card p-6">
          <h2 className="section-title">{m.claim.expiredHeading}</h2>
          <p className="mt-2 text-sm">{m.claim.expiredBody}</p>
        </section>
      )}

      {purged && (
        <section role="status" className="card p-6">
          <h2 className="section-title">{d.purgedHeading}</h2>
          <p className="mt-2 text-sm">{d.purgedBody}</p>
        </section>
      )}

      {!purged && questions.length > 0 && (uploadsOpen || uploads.length > 0) && (
        <section className="card p-6">
          <h2 className="section-title">{f.heading}</h2>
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
        <section role="status" className="card p-6">
          <h2 className="section-title">{d.workingHeading}</h2>
          <p className="mt-2 text-sm">{fill(d.workingBody, { email: to })}</p>
          {expected && <p className="mt-2 text-sm text-muted">{fill(d.expected, { date: formatLagos(expected.toISOString()) })}</p>}
        </section>
      )}

      {!purged && ticket.status === "in_progress" && stage === "revision" && (
        <section role="status" className="card p-6">
          <h2 className="section-title">{d.revisionHeading}</h2>
          <p className="mt-2 text-sm">{fill(d.revisionBody, { email: to })}</p>
        </section>
      )}

      {!purged && ticket.status === "delivered" && (
        <>
          <section role="status" className="card p-6">
            <h2 className="section-title">{d.sentHeading}</h2>
            <p className="mt-2 text-sm">{fill(d.sentBody, { email: to })}</p>
            {ticket.purge_due_at && <p className="mt-2 text-sm text-muted">{fill(d.deleteOn, { date: formatLagos(ticket.purge_due_at) })}</p>}
          </section>
          <section className="card p-6">
            <h2 className="section-title">{d.changeHeading}</h2>
            <RevisionForm reference={ticket.reference} remaining={remaining} />
          </section>
          <section className="card p-6">
            <h2 className="section-title">{d.confirmHeading}</h2>
            <ConfirmForm reference={ticket.reference} />
          </section>
        </>
      )}

      {!purged && ticket.status === "completed" && (
        <section role="status" className="card p-6">
          <h2 className="section-title">{d.doneHeading}</h2>
          {ticket.purge_due_at && <p className="mt-2 text-sm">{fill(d.doneBody, { date: formatLagos(ticket.purge_due_at) })}</p>}
        </section>
      )}
      </div>
      <aside aria-label={m.linesHeading} className="lg:sticky lg:top-8">
        <Receipt
          heading={m.reference}
          reference={ticket.reference}
          totalLabel={m.receiptTotal}
          total={formatMinor(total, currency)}
          lines={lines.map((l, i) => ({ key: String(i), text: `${l.description}${l.quantity > 1 ? ` × ${l.quantity}` : ""}`, amount: formatMinor(Number(l.amount_minor), l.currency) }))}
        />
      </aside>
      </div>
    </>
  );
}

export default function RequestStatusPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<RequestSkeleton />}>
      <RequestStatus params={params} />
    </Suspense>
  );
}
