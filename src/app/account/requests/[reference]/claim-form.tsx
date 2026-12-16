"use client";

import { useActionState } from "react";
import { getMessages } from "@/lib/i18n";
import { claimPaymentAction, type ClaimState } from "./actions";

type Props = { reference: string; defaults: { senderName: string; amount: string; transferredAt: string }; updating: boolean; topUp?: boolean };

const initial: ClaimState = { status: "idle" };

export function ClaimForm({ reference, defaults, updating, topUp = false }: Props) {
  const m = getMessages().services.request.claim;
  // On an underpayment the same form tells us about the difference, so only these labels change.
  const settle = getMessages().services.request.settle;
  const [state, formAction, pending] = useActionState(claimPaymentAction, initial);
  const fieldErrors = state.status === "invalid" ? state.errors : {};
  const field = "field";
  const error = (key: keyof typeof fieldErrors) => (fieldErrors[key] ? m.fieldErrors[fieldErrors[key]!] : null);

  return (
    <form action={formAction} className="mt-4 space-y-4" noValidate>
      <input type="hidden" name="reference" value={reference} />

      <div>
        <label htmlFor="senderName" className="block text-sm font-medium">{m.senderLabel}</label>
        <input id="senderName" name="senderName" type="text" autoComplete="off" defaultValue={defaults.senderName} className={field}
          aria-invalid={Boolean(error("senderName"))} aria-describedby="senderName-help senderName-error" />
        <p id="senderName-help" className="mt-1 text-sm text-muted">{m.senderHelp}</p>
        {error("senderName") && <p id="senderName-error" role="alert" className="mt-1 text-sm text-ink">{error("senderName")}</p>}
      </div>

      <div>
        <label htmlFor="amount" className="block text-sm font-medium">{topUp ? settle.topUpAmountLabel : m.amountLabel}</label>
        <input id="amount" name="amount" type="text" inputMode="decimal" autoComplete="off" defaultValue={defaults.amount} className={field}
          aria-invalid={Boolean(error("amount"))} aria-describedby="amount-error" />
        {error("amount") && <p id="amount-error" role="alert" className="mt-1 text-sm text-ink">{error("amount")}</p>}
      </div>

      <div>
        <label htmlFor="transferredAt" className="block text-sm font-medium">{m.timeLabel}</label>
        <input id="transferredAt" name="transferredAt" type="datetime-local" defaultValue={defaults.transferredAt} className={field}
          aria-invalid={Boolean(error("transferredAt"))} aria-describedby="transferredAt-error" />
        {error("transferredAt") && <p id="transferredAt-error" role="alert" className="mt-1 text-sm text-ink">{error("transferredAt")}</p>}
      </div>

      {state.status === "rejected" && <p role="alert" className="notice">{m.rejections[state.code]}</p>}
      {state.status === "signin" && <p role="alert" className="notice">{m.signIn}</p>}
      {state.status === "ok" && <p role="status" className="notice">{m.saved}</p>}

      <button type="submit" disabled={pending} className="btn btn-primary">
        {pending ? m.saving : topUp ? (updating ? settle.topUpUpdate : settle.topUpSubmit) : updating ? m.update : m.submit}
      </button>
    </form>
  );
}
