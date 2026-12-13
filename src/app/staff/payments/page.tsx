import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionForm } from "@/components/staff/action-form";
import { StaffShell } from "@/components/staff-shell";
import { formatLagos, lagosToday, toLagosInput } from "@/lib/dates";
import { formatMinor, minorToNairaInput } from "@/lib/money";
import { requireStaff } from "@/lib/staff/context";
import { staffErrorMessage } from "@/lib/staff/messages";
import { loadQueue, loadRefundQueue, loadUnmatchedCredits, StaffDbError, type QueueRow, type RefundQueueRow, type UnmatchedCredit } from "@/lib/staff/payments-db";
import { confirmPaymentAction, confirmTopupAction, recordCreditAction, reopenPaymentAction } from "./actions";
import { RefundPanel } from "./refund-panel";

export const metadata: Metadata = { title: "Payments", robots: { index: false } };
type SearchParams = Promise<{ done?: string }>;

const DONE: Record<string, string> = {
  paid: "Payment confirmed. Work on the request can begin.",
  overpaid: "Payment confirmed as overpaid. Work can begin, and the extra amount needs sorting out with the customer.",
  underpaid: "Recorded as underpaid. Work has not started. The customer sees the shortfall and can pay the difference or ask for a refund, and the request page shows the date by which to choose.",
  topup_part: "Top-up confirmed, but the payment is still short. Work has not started.",
  refunded: "Refund recorded. The customer's account details were deleted and the request is closed.",
  credit: "Bank credit recorded. Now confirm the payment it belongs to.",
  reopened: "Payment reopened with a fresh payment window. The reason is in the audit log.",
};

const field = "mt-1 w-full rounded-md border border-line bg-surface px-3 py-2";

function creditLabel(c: UnmatchedCredit, expected: number): string {
  const rel = c.amount_minor === expected ? "matches the amount" : c.amount_minor < expected ? "less than due" : "more than due";
  return [formatMinor(c.amount_minor, c.currency), formatLagos(c.credited_at), c.sender_name, c.bank_reference, rel].filter(Boolean).join(" · ");
}

function shortfallOf(row: QueueRow): number {
  return Math.max(0, row.amount_expected_minor - (row.amount_received_minor ?? 0));
}

function sortedForTopup(credits: UnmatchedCredit[], row: QueueRow): UnmatchedCredit[] {
  const gap = shortfallOf(row);
  return [...credits].filter((c) => c.currency === row.currency).sort((a, b) => Number(b.amount_minor === gap) - Number(a.amount_minor === gap));
}

function PaymentCard({ row, credits, me }: { row: QueueRow; credits: UnmatchedCredit[]; me: { id: string; role: string } }) {
  const otherOperator = me.role === "operator" && row.assignee_id !== null && row.assignee_id !== me.id;
  // Exact matches first, then the nearest in time to the customer's claim.
  const sorted = [...credits].filter((c) => c.currency === row.currency).sort((a, b) => Number(b.amount_minor === row.amount_expected_minor) - Number(a.amount_minor === row.amount_expected_minor));
  const claimedGap = row.amount_claimed_minor !== null && row.amount_claimed_minor !== row.amount_expected_minor;

  return (
    <li className="rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-mono text-base">{row.ticket_reference} <span className="text-muted">· {row.payment_reference}</span></p>
        <p className="text-sm text-muted">{row.status.replaceAll("_", " ")}{row.is_test ? " · TEST" : ""}</p>
      </div>
      <dl className="mt-3 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
        <div><dt className="text-muted">Amount due</dt><dd className="font-semibold">{formatMinor(row.amount_expected_minor, row.currency)}</dd></div>
        {row.amount_claimed_minor !== null && (row.status !== "underpaid" || row.topup_claimed_at !== null) && (
          <div><dt className="text-muted">{row.status === "underpaid" ? "Customer says they paid the difference" : "Customer says they paid"}</dt><dd>{formatMinor(row.amount_claimed_minor, row.currency)}{claimedGap ? " (differs from the amount due)" : ""}</dd></div>
        )}
        {row.sender_name && (row.status !== "underpaid" || row.topup_claimed_at !== null) && <div><dt className="text-muted">Sender name given</dt><dd>{row.sender_name}</dd></div>}
        {row.claimed_paid_at && (row.status !== "underpaid" || row.topup_claimed_at !== null) && <div><dt className="text-muted">Sent at</dt><dd>{formatLagos(row.claimed_paid_at)}</dd></div>}
        {row.expires_at && row.status !== "underpaid" && <div><dt className="text-muted">{row.status === "expired" ? "Expired at" : "Payment window ends"}</dt><dd>{formatLagos(row.expires_at)}{row.claim_overdue ? " (passed)" : ""}</dd></div>}
        {row.claim_overdue && <div className="sm:col-span-2"><dt className="sr-only">Overdue</dt><dd className="rounded-md border border-line px-3 py-2 text-muted">The payment window has passed, but the customer says they have paid, so this request has not expired. Please check the bank account and confirm or reply to the customer.</dd></div>}
        {row.status === "underpaid" && (
          <>
            <div><dt className="text-muted">Received so far</dt><dd>{formatMinor(row.amount_received_minor ?? 0, row.currency)}</dd></div>
            <div><dt className="text-muted">Still to pay</dt><dd className="font-semibold">{formatMinor(shortfallOf(row), row.currency)}</dd></div>
            {row.settle_by && <div><dt className="text-muted">Customer must settle by</dt><dd>{formatLagos(row.settle_by)}{row.settle_passed ? " (passed)" : ""}</dd></div>}
          </>
        )}
        <div><dt className="text-muted">Requested</dt><dd>{formatLagos(row.created_at)}</dd></div>
      </dl>

      {otherOperator && <p className="mt-4 text-sm text-muted">This ticket is assigned to another operator. An admin can act on it.</p>}

      {!otherOperator && (row.status === "pending" || row.status === "awaiting_confirmation") && (
        <div className="mt-4 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">Confirm against the bank credit</h3>
          {sorted.length === 0 ? (
            <p className="mt-2 text-sm text-muted">No unmatched bank credit is recorded yet. Check the bank account, record the credit below, then come back.</p>
          ) : (
            <ActionForm action={confirmPaymentAction} submitLabel="Confirm payment" pendingLabel="Confirming…" className="mt-2 max-w-xl">
              <input type="hidden" name="paymentId" value={row.payment_id} />
              <label htmlFor={`credit-${row.payment_id}`} className="block text-sm">Bank credit that paid for this request</label>
              <select id={`credit-${row.payment_id}`} name="creditId" defaultValue="" className={field}>
                <option value="" disabled>Choose a credit…</option>
                {sorted.map((c) => <option key={c.credit_id} value={c.credit_id}>{creditLabel(c, row.amount_expected_minor)}</option>)}
              </select>
              <p className="mt-2 text-sm text-muted">Check the credit in the bank account itself, not a screenshot. A credit that differs from the amount due is recorded as underpaid or overpaid.</p>
            </ActionForm>
          )}
        </div>
      )}

      {!otherOperator && row.status === "expired" && (
        <div className="mt-4 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">Reopen this payment</h3>
          <ActionForm action={reopenPaymentAction} submitLabel="Reopen payment" pendingLabel="Reopening…" className="mt-2 max-w-xl">
            <input type="hidden" name="paymentId" value={row.payment_id} />
            <label htmlFor={`reason-${row.payment_id}`} className="block text-sm">Reason (kept in the audit log, not shown to the customer)</label>
            <input id={`reason-${row.payment_id}`} name="reason" type="text" maxLength={300} autoComplete="off" className={field} />
          </ActionForm>
        </div>
      )}

      {!otherOperator && row.status === "underpaid" && row.refund_status !== null && (
        <p className="mt-4 border-t border-line pt-4 text-sm text-muted">
          The customer has asked for a refund of {formatMinor(row.amount_received_minor ?? 0, row.currency)}. An admin pays it from the refund section on this page. A top-up cannot be confirmed unless the customer withdraws the request.
        </p>
      )}

      {!otherOperator && row.status === "underpaid" && row.refund_status === null && (
        <div className="mt-4 border-t border-line pt-4">
          <h3 className="text-sm font-semibold">Confirm a top-up against its own bank credit</h3>
          {sortedForTopup(credits, row).length === 0 ? (
            <p className="mt-2 text-sm text-muted">No unmatched bank credit is recorded yet. When the customer has paid the difference, check the bank account, record the credit below, then come back.</p>
          ) : (
            <ActionForm action={confirmTopupAction} submitLabel="Confirm top-up" pendingLabel="Confirming…" className="mt-2 max-w-xl">
              <input type="hidden" name="paymentId" value={row.payment_id} />
              <label htmlFor={`topup-${row.payment_id}`} className="block text-sm">Bank credit that paid the difference</label>
              <select id={`topup-${row.payment_id}`} name="creditId" defaultValue="" className={field}>
                <option value="" disabled>Choose a credit…</option>
                {sortedForTopup(credits, row).map((c) => <option key={c.credit_id} value={c.credit_id}>{creditLabel(c, shortfallOf(row))}</option>)}
              </select>
              <p className="mt-2 text-sm text-muted">Check the credit in the bank account itself. When the total reaches the amount due, work starts. If it is still short, the payment stays underpaid.</p>
            </ActionForm>
          )}
        </div>
      )}
    </li>
  );
}

async function Content({ searchParams }: { searchParams: SearchParams }) {
  const { done } = await searchParams;
  const { supabase, staff } = await requireStaff();

  let queue: QueueRow[] = [];
  let refunds: RefundQueueRow[] = [];
  let credits: UnmatchedCredit[] = [];
  let failure: string | null = null;
  try {
    [queue, credits, refunds] = await Promise.all([loadQueue(supabase), loadUnmatchedCredits(supabase), staff.role === "admin" ? loadRefundQueue(supabase) : Promise.resolve([])]);
  } catch (error) {
    failure = staffErrorMessage(error instanceof StaffDbError ? error.key : null);
  }

  const groups: { title: string; hint?: string; rows: QueueRow[] }[] = [
    { title: "Customer says they have paid", hint: "Check each against the bank account.", rows: queue.filter((r) => r.status === "awaiting_confirmation") },
    { title: "Not yet claimed", hint: "No “I have paid” yet. You can still confirm one if the money is in the account.", rows: queue.filter((r) => r.status === "pending") },
    { title: "Underpaid", hint: "The customer pays the difference or asks for a refund before the settle-by date. Confirm a top-up here once its credit is in the bank.", rows: queue.filter((r) => r.status === "underpaid") },
    { title: "Expired, can be reopened", hint: "Reopen only when the customer has a real reason, and write it down.", rows: queue.filter((r) => r.status === "expired") },
  ];

  return (
    <>
      {done && DONE[done] && <p role="status" className="mb-6 rounded-md border border-line bg-surface px-4 py-3 text-sm">{DONE[done]}</p>}
      {failure && <p role="alert" className="mb-6 rounded-md border border-line bg-surface px-4 py-3 text-sm">{failure}</p>}

      {groups.map((g) => g.rows.length > 0 && (
        <section key={g.title} className="mb-10">
          <h2 className="text-lg font-semibold">{g.title} <span className="font-normal text-muted">({g.rows.length})</span></h2>
          {g.hint && <p className="mt-1 text-sm text-muted">{g.hint}</p>}
          <ul className="mt-4 space-y-4">{g.rows.map((r) => <PaymentCard key={r.payment_id} row={r} credits={credits} me={{ id: staff.id, role: staff.role }} />)}</ul>
        </section>
      ))}
      {staff.role === "admin" && refunds.length > 0 && (
        <section className="mb-10">
          <h2 className="text-lg font-semibold">Refunds to pay <span className="font-normal text-muted">({refunds.length})</span></h2>
          <p className="mt-1 text-sm text-muted">Customers who chose a refund of an underpayment. Only an admin can see the account and record the payment.</p>
          <ul className="mt-4 space-y-4">
            {refunds.map((r) => (
              <li key={r.refund_id} className="rounded-xl border border-line bg-surface p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-mono text-base">{r.ticket_reference} <span className="text-muted">· {r.payment_reference}</span></p>
                  <p className="text-sm text-muted">{r.is_test ? "TEST" : "refund requested"}</p>
                </div>
                <dl className="mt-3 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
                  <div><dt className="text-muted">Amount to refund</dt><dd className="font-semibold">{formatMinor(r.amount_minor, r.currency)}</dd></div>
                  <div><dt className="text-muted">Asked for</dt><dd>{formatLagos(r.requested_at)}</dd></div>
                </dl>
                <RefundPanel refundId={r.refund_id} hasDetails={r.has_details} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {!failure && queue.length === 0 && <p className="mb-10 text-muted">Nothing is waiting. Payments appear here when customers submit requests.</p>}

      <section className="mb-10 max-w-xl rounded-xl border border-line bg-surface p-5">
        <h2 className="text-lg font-semibold">Record a bank credit</h2>
        <p className="mt-1 text-sm text-muted">Copy it from the bank statement, exactly as the bank shows it. Then confirm the payment it belongs to.</p>
        <ActionForm action={recordCreditAction} submitLabel="Record credit" pendingLabel="Recording…" className="mt-4 space-y-3">
          <div>
            <label htmlFor="amount" className="block text-sm">Amount (naira)</label>
            <input id="amount" name="amount" type="text" inputMode="decimal" autoComplete="off" placeholder={minorToNairaInput(500000)} className={field} />
          </div>
          <div>
            <label htmlFor="creditedAt" className="block text-sm">Date and time on the statement (Nigerian time)</label>
            <input id="creditedAt" name="creditedAt" type="datetime-local" defaultValue={toLagosInput(new Date().toISOString())} max={`${lagosToday()}T23:59`} className={field} />
          </div>
          <div>
            <label htmlFor="senderName" className="block text-sm">Sender name (optional)</label>
            <input id="senderName" name="senderName" type="text" maxLength={120} autoComplete="off" className={field} />
          </div>
          <div>
            <label htmlFor="bankReference" className="block text-sm">Bank reference or session ID (optional, stops the same credit being entered twice)</label>
            <input id="bankReference" name="bankReference" type="text" maxLength={80} autoComplete="off" className={field} />
          </div>
          <div>
            <label htmlFor="narration" className="block text-sm">Narration (optional)</label>
            <input id="narration" name="narration" type="text" maxLength={300} autoComplete="off" className={field} />
          </div>
        </ActionForm>
      </section>

      <section className="mb-10">
        <h2 className="text-lg font-semibold">Unmatched bank credits <span className="font-normal text-muted">({credits.length})</span></h2>
        {credits.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Every recorded credit has been matched to a payment.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="text-muted"><tr><th className="py-2 pr-4 font-medium">Amount</th><th className="py-2 pr-4 font-medium">Time</th><th className="py-2 pr-4 font-medium">Sender</th><th className="py-2 font-medium">Bank reference</th></tr></thead>
              <tbody className="divide-y divide-line">
                {credits.map((c) => (
                  <tr key={c.credit_id}><td className="py-2 pr-4">{formatMinor(c.amount_minor, c.currency)}</td><td className="py-2 pr-4">{formatLagos(c.credited_at)}</td><td className="py-2 pr-4">{c.sender_name ?? ""}</td><td className="py-2 font-mono">{c.bank_reference ?? ""}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

export default function PaymentsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <StaffShell signedIn>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">Payments</h1>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </StaffShell>
  );
}
