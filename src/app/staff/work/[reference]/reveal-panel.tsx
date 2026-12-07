"use client";

import { useActionState, useState } from "react";
import { REVEAL_REASONS } from "@/lib/staff/work-text";
import { revealPersonalDetailsAction, type RevealState } from "../actions";

const idle: RevealState = { status: "idle" };

function show(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) return value.join(", ");
  return JSON.stringify(value, null, 2);
}

/** Shows the sensitive answers only after a reason is chosen. The database logs the read. Nothing here is kept or put in a link. */
export function RevealPanel({ reference, fields }: { reference: string; fields: string[] }) {
  const [state, action, pending] = useActionState(revealPersonalDetailsAction, idle);
  const [hidden, setHidden] = useState(false);
  if (fields.length === 0) return <p className="text-sm text-muted">This request has no sensitive details.</p>;

  if (state.status === "ok" && !hidden) {
    return (
      <div>
        <dl className="space-y-3 text-sm">
          {state.fields.map((f) => (
            <div key={f.key}><dt className="text-muted">{f.key.replaceAll("_", " ")}</dt><dd className="whitespace-pre-wrap break-words">{show(f.value)}</dd></div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-muted">This view was logged. The details are shown on this screen only. Do not copy them into WhatsApp or a shared folder.</p>
        <button type="button" onClick={() => setHidden(true)} className="mt-3 rounded-md border border-ink px-4 py-2 text-sm font-medium">Hide details</button>
      </div>
    );
  }

  return (
    <form action={(fd) => { setHidden(false); action(fd); }} className="max-w-md">
      <input type="hidden" name="reference" value={reference} />
      <p className="text-sm text-muted">Held back: {fields.map((f) => f.replaceAll("_", " ")).join(", ")}.</p>
      <label htmlFor="reason" className="mt-3 block text-sm">Why do you need to see them? (recorded)</label>
      <select id="reason" name="reason" defaultValue="" className="mt-1 w-full rounded-md border border-line bg-surface px-3 py-2">
        <option value="" disabled>Choose a reason…</option>
        {REVEAL_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
      </select>
      {state.status === "error" && <p role="alert" className="mt-3 rounded-md border border-line bg-paper px-3 py-2 text-sm">{state.message}</p>}
      <button type="submit" disabled={pending} className="mt-3 rounded-md bg-signal px-4 py-2.5 text-sm font-medium text-on-signal hover:opacity-90 disabled:opacity-60">{pending ? "Opening…" : "Show details"}</button>
    </form>
  );
}
