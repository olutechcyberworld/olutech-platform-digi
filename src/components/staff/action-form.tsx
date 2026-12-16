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
      {state.status === "error" && <p role="alert" className="mt-3 notice">{state.message}</p>}
      <button type="submit" disabled={pending} aria-busy={pending} className={buttonClassName ?? "mt-3 btn btn-primary btn-sm"}>
        {pending ? pendingLabel : submitLabel}
      </button>
    </form>
  );
}
