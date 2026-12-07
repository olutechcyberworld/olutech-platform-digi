"use client";

import { useActionState } from "react";
import { getMessages } from "@/lib/i18n";
import { fill } from "@/lib/i18n/fill";
import { confirmDeliveryAction, removeUploadAction, requestRevisionAction, uploadFileAction, type DeliveryActionState } from "./delivery-actions";

const idle: DeliveryActionState = { status: "idle" };
const button = "rounded-md bg-signal px-4 py-2.5 text-sm font-medium text-on-signal hover:opacity-90 disabled:opacity-60";

function Message({ state, okText, signIn }: { state: DeliveryActionState; okText?: string; signIn: string }) {
  const m = getMessages().services.request.files;
  if (state.status === "rejected") return <p role="alert" className="mt-2 rounded-md border border-line bg-paper px-3 py-2 text-sm">{m.rejections[state.reason]}</p>;
  if (state.status === "signin") return <p role="alert" className="mt-2 rounded-md border border-line bg-paper px-3 py-2 text-sm">{signIn}</p>;
  if (state.status === "ok" && okText) return <p role="status" className="mt-2 text-sm text-muted">{okText}</p>;
  return null;
}

export function UploadForm({ reference, fieldKey, accept, disabled }: { reference: string; fieldKey: string; accept: string[]; disabled: boolean }) {
  const m = getMessages().services.request.files;
  const [state, action, pending] = useActionState(uploadFileAction, idle);
  return (
    <form action={action} className="mt-3">
      <input type="hidden" name="reference" value={reference} />
      <input type="hidden" name="fieldKey" value={fieldKey} />
      <label htmlFor={`file-${fieldKey}`} className="sr-only">{m.choose}</label>
      <input id={`file-${fieldKey}`} name="file" type="file" accept={accept.join(",")} disabled={disabled || pending} className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:py-2" />
      <button type="submit" disabled={disabled || pending} className={`${button} mt-3`}>{pending ? m.uploading : m.upload}</button>
      <Message state={state} okText={m.uploaded} signIn={m.signIn} />
    </form>
  );
}

export function RemoveButton({ reference, documentId, filename }: { reference: string; documentId: string; filename: string }) {
  const m = getMessages().services.request.files;
  const [state, action, pending] = useActionState(removeUploadAction, idle);
  return (
    <form action={action} className="inline">
      <input type="hidden" name="reference" value={reference} />
      <input type="hidden" name="documentId" value={documentId} />
      <button type="submit" disabled={pending} aria-label={`${m.remove}: ${filename}`} className="text-sm underline hover:no-underline disabled:opacity-60">{pending ? m.removing : m.remove}</button>
      <Message state={state} signIn={m.signIn} />
    </form>
  );
}

export function RevisionForm({ reference, remaining }: { reference: string; remaining: number }) {
  const d = getMessages().services.request.delivery;
  const f = getMessages().services.request.files;
  const [state, action, pending] = useActionState(requestRevisionAction, idle);
  if (remaining <= 0) return <p className="mt-2 text-sm text-muted">{d.changeNone}</p>;
  return (
    <form action={action} className="mt-3 max-w-md">
      <input type="hidden" name="reference" value={reference} />
      <p className="text-sm text-muted">{fill(d.changeRemaining, { n: remaining })}</p>
      <label htmlFor="note" className="mt-3 block text-sm font-medium">{d.changeLabel}</label>
      <textarea id="note" name="note" rows={4} maxLength={2000} className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2.5" />
      <button type="submit" disabled={pending} className={`${button} mt-3`}>{pending ? d.changeSending : d.changeSubmit}</button>
      <Message state={state} okText={d.changeSent} signIn={f.signIn} />
    </form>
  );
}

export function ConfirmForm({ reference }: { reference: string }) {
  const d = getMessages().services.request.delivery;
  const f = getMessages().services.request.files;
  const [state, action, pending] = useActionState(confirmDeliveryAction, idle);
  return (
    <form action={action} className="mt-3 max-w-md">
      <input type="hidden" name="reference" value={reference} />
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="saved" className="mt-1 h-4 w-4" />
        <span>{d.confirmLabel}</span>
      </label>
      <p className="mt-2 text-sm text-muted">{d.confirmWarning}</p>
      <button type="submit" disabled={pending} className={`${button} mt-3`}>{pending ? d.confirmSending : d.confirmSubmit}</button>
      <Message state={state} signIn={f.signIn} />
    </form>
  );
}
