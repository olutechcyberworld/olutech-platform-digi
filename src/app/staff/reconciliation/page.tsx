import type { Metadata } from "next";
import { Suspense } from "react";
import { StaffShell } from "@/components/staff-shell";
import { addDays, daysBetween, formatLagos, lagosToday, parseDateField } from "@/lib/dates";
import { formatMinor } from "@/lib/money";
import { requireStaff } from "@/lib/staff/context";
import { staffErrorMessage } from "@/lib/staff/messages";
import { loadReconciliation, StaffDbError, type ReconciliationRow } from "@/lib/staff/payments-db";

export const metadata: Metadata = { title: "Reconciliation", robots: { index: false } };
type SearchParams = Promise<{ from?: string; to?: string }>;

const field = "mt-1 rounded-md border border-line bg-surface px-3 py-2";

function Table({ title, note, head, rows }: { title: string; note?: string; head: string[]; rows: string[][] }) {
  return (
    <section className="mb-10">
      <h2 className="text-lg font-semibold">{title} <span className="font-normal text-muted">({rows.length})</span></h2>
      {note && <p className="mt-1 text-sm text-muted">{note}</p>}
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted">None.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[40rem] text-left text-sm">
            <thead className="text-muted"><tr>{head.map((h) => <th key={h} className="py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="py-2 pr-4 align-top">{c}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const money = (minor: number | null, currency: string | null) => (minor === null || currency === null ? "" : formatMinor(minor, currency));

async function Content({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const { supabase } = await requireStaff();

  const today = lagosToday();
  const to = parseDateField(params.to ?? "") ?? today;
  const from = parseDateField(params.from ?? "") ?? to;
  const invalid = daysBetween(from, to) < 0 || daysBetween(from, to) > 92;

  let rows: ReconciliationRow[] = [];
  let failure: string | null = invalid ? staffErrorMessage("reconciliation.invalid_range") : null;
  if (!invalid) {
    try {
      rows = await loadReconciliation(supabase, from, to);
    } catch (error) {
      failure = staffErrorMessage(error instanceof StaffDbError ? error.key : null);
    }
  }

  const confirmed = rows.filter((r) => r.kind === "confirmed");
  const real = confirmed.filter((r) => !r.is_test);
  const sum = (list: ReconciliationRow[]) => list.reduce((t, r) => t + (r.amount_received_minor ?? 0), 0);

  return (
    <>
      <form method="get" className="mb-8 flex flex-wrap items-end gap-4">
        <div><label htmlFor="from" className="block text-sm">From</label><input id="from" name="from" type="date" defaultValue={from} max={today} className={field} /></div>
        <div><label htmlFor="to" className="block text-sm">To</label><input id="to" name="to" type="date" defaultValue={to} max={addDays(today, 1)} className={field} /></div>
        <button type="submit" className="rounded-md border border-ink px-4 py-2.5 text-sm font-medium">Show</button>
      </form>
      {failure && <p role="alert" className="mb-6 rounded-md border border-line bg-surface px-4 py-3 text-sm">{failure}</p>}

      {!failure && (
        <>
          <p className="mb-8 max-w-[60ch] text-sm text-muted">
            Dates are Nigerian time. Compare every line below with the bank statement for the same dates. Real payments confirmed in this period total{" "}
            <span className="font-semibold text-ink">{formatMinor(sum(real), "NGN")}</span> across {real.length}. Test payments are listed but left out of that total.
          </p>

          <Table
            title="Confirmed payments"
            note="Each row shows the credit that backs it. The amounts should agree with the statement."
            head={["Payment", "Ticket", "Status", "Due", "Received", "Confirmed", "By", "Credit time", "Bank reference"]}
            rows={confirmed.map((r) => [
              r.payment_reference ?? "", `${r.ticket_reference ?? ""}${r.is_test ? " (test)" : ""}`, (r.status ?? "").replaceAll("_", " "),
              money(r.amount_expected_minor, r.currency), money(r.amount_received_minor, r.currency), r.confirmed_at ? formatLagos(r.confirmed_at) : "",
              r.confirmed_by_name ?? "", r.credited_at ? formatLagos(r.credited_at) : "", r.bank_reference ?? "",
            ])}
          />
          <Table
            title="Top-ups"
            note="Money paid towards an underpayment, each backed by its own credit."
            head={["Payment", "Ticket", "Top-up", "Confirmed", "By", "Credit time", "Bank reference"]}
            rows={rows.filter((r) => r.kind === "topup").map((r) => [
              r.payment_reference ?? "", `${r.ticket_reference ?? ""}${r.is_test ? " (test)" : ""}`, money(r.amount_received_minor, r.currency),
              r.confirmed_at ? formatLagos(r.confirmed_at) : "", r.confirmed_by_name ?? "", r.credited_at ? formatLagos(r.credited_at) : "", r.bank_reference ?? "",
            ])}
          />
          <Table
            title="Refunds paid"
            note="Money sent back to customers. Each should appear as a debit on the bank statement with this reference."
            head={["Payment", "Ticket", "Refunded", "Paid", "By", "Bank reference"]}
            rows={rows.filter((r) => r.kind === "refund").map((r) => [
              r.payment_reference ?? "", `${r.ticket_reference ?? ""}${r.is_test ? " (test)" : ""}`, money(r.amount_received_minor, r.currency),
              r.confirmed_at ? formatLagos(r.confirmed_at) : "", r.confirmed_by_name ?? "", r.bank_reference ?? "",
            ])}
          />
          <Table
            title="Open payments"
            note="Not yet confirmed. These are all open payments, whatever the date."
            head={["Payment", "Ticket", "Status", "Due", "Sender given", "Sent at"]}
            rows={rows.filter((r) => r.kind === "open").map((r) => [
              r.payment_reference ?? "", `${r.ticket_reference ?? ""}${r.is_test ? " (test)" : ""}`, (r.status ?? "").replaceAll("_", " "),
              money(r.amount_expected_minor, r.currency), r.sender_name ?? "", r.claimed_paid_at ? formatLagos(r.claimed_paid_at) : "",
            ])}
          />
          <Table
            title="Bank credits that match no payment"
            note="Money recorded from the bank that no payment claims. Find out whose it is, or record the payment it belongs to."
            head={["Amount", "Time", "Sender", "Narration", "Bank reference"]}
            rows={rows.filter((r) => r.kind === "unmatched_credit").map((r) => [
              money(r.credit_amount_minor, r.currency), r.credited_at ? formatLagos(r.credited_at) : "", r.credit_sender_name ?? "", r.credit_narration ?? "", r.bank_reference ?? "",
            ])}
          />
        </>
      )}
    </>
  );
}

export default function ReconciliationPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <StaffShell signedIn>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">Reconciliation</h1>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </StaffShell>
  );
}
