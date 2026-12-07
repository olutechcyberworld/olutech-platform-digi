"use client";

import { useActionState, type ReactNode } from "react";

export type StaffActionState = { status: "idle" } | { status: "error"; message: string };

/**
 * A form that calls a staff server action. A refusal comes back as a message shown beside the button. A success
 * redirects (so the page shows a banner), which is why only failures are shown here.
 */
export function ActionForm({
  action, submitLabel, pendingLabel, children, className, buttonClassName,
}: {
  action: (previous: StaffActionState, formData: FormData) => Promise<StaffActionState>;
  submitLabel: string;
  pendingLabel: string;
  children: ReactNode;
  className?: string;
  buttonClassName?: string;
}) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" } as StaffActionState);
  return (
    <form action={formAction} className={className} noValidate>
      {children}
      {state.status === "error" && <p role="alert" className="mt-3 rounded-md border border-line bg-paper px-3 py-2 text-sm">{state.message}</p>}
      <button type="submit" disabled={pending} className={buttonClassName ?? "mt-3 rounded-md bg-signal px-4 py-2.5 text-sm font-medium text-on-signal hover:opacity-90 disabled:opacity-60"}>
        {pending ? pendingLabel : submitLabel}
      </button>
    </form>
  );
}
