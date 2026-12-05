import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { PageShell } from "@/components/page-shell";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { formatLagos } from "@/lib/dates";
import { getMessages } from "@/lib/i18n";
import { formatMinor } from "@/lib/money";
import { bankDetailsFromConfig } from "@/lib/payments/bank-details";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Your request", robots: { index: false } };
type Params = Promise<{ reference: string }>;

type Payment = { reference: string; amount_expected_minor: number; currency: string; status: string; expires_at: string | null; payment_method_id: string };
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
    .select("reference, status, is_test, created_at, summary, payments(reference, amount_expected_minor, currency, status, expires_at, payment_method_id), price_lines(description, quantity, amount_minor, currency)")
    .eq("reference", reference)
    .maybeSingle();
  if (!ticket) notFound();

  const payment = (ticket.payments as Payment[] | null)?.[0];
  const lines = (ticket.price_lines as Line[] | null) ?? [];

  // Bank details are readable only by the server layer. They are shown for this customer's own unpaid request, and only when complete.
  let bank = null;
  if (payment && payment.status === "pending") {
    const { data: method } = await createAdminClient().from("payment_methods").select("active, config").eq("id", payment.payment_method_id).maybeSingle();
    bank = method?.active ? bankDetailsFromConfig(method.config) : null;
  }

  return (
    <>
      <p className="text-muted">{m.reference}: <span className="font-mono text-ink">{ticket.reference}</span></p>
      <p className="mt-1 text-sm text-muted">{m.status}: {payment?.status === "pending" ? m.awaitingPayment : String(ticket.status).replaceAll("_", " ")}</p>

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

      {payment && payment.status === "pending" && (
        <section className="mt-8 max-w-md rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">{m.payHeading}</h2>
          <dl className="mt-4 space-y-3 text-sm">
            <div><dt className="text-muted">{m.payAmount}</dt><dd className="text-xl font-semibold">{formatMinor(Number(payment.amount_expected_minor), payment.currency)}</dd></div>
            <div><dt className="text-muted">{m.payReference}</dt><dd className="font-mono text-base">{payment.reference}</dd><dd className="mt-1 text-muted">{m.payReferenceHelp}</dd></div>
            {payment.expires_at && <div><dt className="text-muted">{m.payBy}</dt><dd>{formatLagos(payment.expires_at)}</dd></div>}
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
