"use client";

import { useActionState, useState } from "react";
import { ActionForm } from "@/components/staff/action-form";
import { formatMinor } from "@/lib/money";
import { recordRefundPaidAction, revealRefundAccountAction, type RefundRevealState } from "./actions";

const idle: RefundRevealState = { status: "idle" };
const field = "mt-1 w-full rounded-md border border-line bg-surface px-3 py-2";

/**
 * Pays one refund. The account is shown only after the admin asks, which the database logs, and only on this screen.
 * Once the transfer has been made at the bank, the admin records its reference, and the database wipes the account.
 */
export function RefundPanel({ refundId, hasDetails }: { refundId: string; hasDetails: boolean }) {
  const [state, action, pending] = useActionState(revealRefundAccountAction, idle);
  const [hidden, setHidden] = useState(false);

  if (!hasDetails) {
    return <p className="mt-4 text-sm text-muted">The customer&rsquo;s account details are no longer held, so this refund cannot be paid from here. Ask the customer for them again.</p>;
  }

  if (state.status === "ok" && !hidden) {
    const { details } = state;
    return (
      <div className="mt-4 border-t border-line pt-4">
        <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          <div><dt className="text-muted">Amount to send</dt><dd className="text-base font-semibold">{formatMinor(state.amountMinor, state.currency)}</dd></div>
          <div><dt className="text-muted">Bank</dt><dd>{details.bankName}</dd></div>
          <div><dt className="text-muted">Account number</dt><dd className="font-mono text-base">{details.accountNumber}</dd></div>
          <div><dt className="text-muted">Account name</dt><dd>{details.accountName}</dd></div>
        </dl>
        <p className="mt-3 text-sm text-muted">This view was logged. The account is shown on this screen only. Do not copy it into WhatsApp or a shared folder.</p>

        <ActionForm action={recordRefundPaidAction} submitLabel="Record refund as paid" pendingLabel="Recording…" className="mt-4 max-w-xl">
          <input type="hidden" name="refundId" value={refundId} />
          <label htmlFor={`bankref-${refundId}`} className="block text-sm">Bank reference or session ID of the refund transfer</label>
          <input id={`bankref-${refundId}`} name="bankReference" type="text" maxLength={80} autoComplete="off" className={field} />
          <p className="mt-2 text-sm text-muted">Send the money from the bank first, then record it here. The customer&rsquo;s account details are deleted when you record it, and the request is closed.</p>
        </ActionForm>
        <button type="button" onClick={() => setHidden(true)} className="mt-3 rounded-md border border-ink px-4 py-2 text-sm font-medium">Hide the account</button>
      </div>
    );
  }

  return (
    <form action={(fd) => { setHidden(false); action(fd); }} className="mt-4 max-w-md border-t border-line pt-4">
      <input type="hidden" name="refundId" value={refundId} />
      <p className="text-sm text-muted">The customer&rsquo;s bank account is held back. Opening it is recorded with your name.</p>
      {state.status === "error" && <p role="alert" className="mt-3 rounded-md border border-line bg-paper px-3 py-2 text-sm">{state.message}</p>}
      <button type="submit" disabled={pending} className="mt-3 rounded-md bg-signal px-4 py-2.5 text-sm font-medium text-on-signal hover:opacity-90 disabled:opacity-60">{pending ? "Opening…" : "Show the account to pay"}</button>
    </form>
  );
}
