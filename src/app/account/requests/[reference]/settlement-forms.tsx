"use client";

import { useActionState } from "react";
import { getMessages } from "@/lib/i18n";
import { requestRefundAction, withdrawRefundAction, type RefundState } from "./settlement-actions";

const initial: RefundState = { status: "idle" };
const field = "mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2.5";

export function RefundForm({ reference }: { reference: string }) {
  const m = getMessages().services.request.settle;
  const [state, formAction, pending] = useActionState(requestRefundAction, initial);
  const errors = state.status === "invalid" ? state.errors : {};
  const error = (key: keyof typeof errors) => (errors[key] ? m.refundErrors[errors[key]!] : null);

  return (
    <form action={formAction} className="mt-4 space-y-4" noValidate>
      <input type="hidden" name="reference" value={reference} />

      <div>
        <label htmlFor="refundBank" className="block text-sm font-medium">{m.bankLabel}</label>
        <input id="refundBank" name="bankName" type="text" autoComplete="off" className={field} aria-invalid={Boolean(error("bankName"))} aria-describedby="refundBank-error" />
        {error("bankName") && <p id="refundBank-error" role="alert" className="mt-1 text-sm text-ink">{error("bankName")}</p>}
      </div>
      <div>
        <label htmlFor="refundNumber" className="block text-sm font-medium">{m.numberLabel}</label>
        <input id="refundNumber" name="accountNumber" type="text" inputMode="numeric" autoComplete="off" className={field} aria-invalid={Boolean(error("accountNumber"))} aria-describedby="refundNumber-error" />
        {error("accountNumber") && <p id="refundNumber-error" role="alert" className="mt-1 text-sm text-ink">{error("accountNumber")}</p>}
      </div>
      <div>
        <label htmlFor="refundName" className="block text-sm font-medium">{m.nameLabel}</label>
        <input id="refundName" name="accountName" type="text" autoComplete="off" className={field} aria-invalid={Boolean(error("accountName"))} aria-describedby="refundName-error" />
        {error("accountName") && <p id="refundName-error" role="alert" className="mt-1 text-sm text-ink">{error("accountName")}</p>}
      </div>

      <p className="text-sm text-muted">{m.refundPrivacy}</p>

      {state.status === "rejected" && <p role="alert" className="rounded-md border border-line bg-paper px-3 py-2 text-sm">{m.rejections[state.code]}</p>}
      {state.status === "signin" && <p role="alert" className="rounded-md border border-line bg-paper px-3 py-2 text-sm">{m.signIn}</p>}
      {state.status === "ok" && <p role="status" className="rounded-md border border-line bg-paper px-3 py-2 text-sm">{m.refundSent}</p>}

      <button type="submit" disabled={pending} className="rounded-md bg-signal px-5 py-3 text-base font-medium text-on-signal hover:opacity-90 disabled:opacity-60">
        {pending ? m.refundSending : m.refundSubmit}
      </button>
    </form>
  );
}

export function WithdrawButton({ reference }: { reference: string }) {
  const m = getMessages().services.request.settle;
  const [state, formAction, pending] = useActionState(withdrawRefundAction, initial);
  return (
    <form action={formAction} className="mt-4">
      <input type="hidden" name="reference" value={reference} />
      {state.status === "rejected" && <p role="alert" className="mb-3 rounded-md border border-line bg-paper px-3 py-2 text-sm">{m.rejections[state.code]}</p>}
      {state.status === "signin" && <p role="alert" className="mb-3 rounded-md border border-line bg-paper px-3 py-2 text-sm">{m.signIn}</p>}
      <button type="submit" disabled={pending} className="rounded-md border border-ink px-4 py-2.5 text-sm font-medium disabled:opacity-60">
        {pending ? m.withdrawing : m.withdraw}
      </button>
    </form>
  );
}
