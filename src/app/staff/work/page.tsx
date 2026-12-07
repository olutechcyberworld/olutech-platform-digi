import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/staff/action-form";
import { StaffShell } from "@/components/staff-shell";
import { formatLagos } from "@/lib/dates";
import { loadDeletionTasks, loadWorkQueue, type DeletionTask, type WorkRow } from "@/lib/documents/db";
import { requireStaff } from "@/lib/staff/context";
import { staffErrorMessage } from "@/lib/staff/messages";
import { StaffDbError } from "@/lib/staff/payments-db";
import { DONE_MESSAGES } from "@/lib/staff/work-text";
import { attestDeletionAction } from "./actions";

export const metadata: Metadata = { title: "Work", robots: { index: false } };
type SearchParams = Promise<{ done?: string }>;

function Queue({ title, hint, rows }: { title: string; hint: string; rows: WorkRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="mb-10">
      <h2 className="text-lg font-semibold">{title} <span className="font-normal text-muted">({rows.length})</span></h2>
      <p className="mt-1 text-sm text-muted">{hint}</p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="text-muted"><tr>{["Request", "Service", "Stage", "Operator", "Paid", "Changes", "Files in / out", ""].map((h) => <th key={h} className="py-2 pr-4 font-medium">{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.ticket_reference}>
                <td className="py-2 pr-4 font-mono">{r.ticket_reference}{r.is_test ? " (test)" : ""}</td>
                <td className="py-2 pr-4">{r.service_slug}</td>
                <td className="py-2 pr-4">{r.stage ?? r.status}</td>
                <td className="py-2 pr-4">{r.assignee_name ?? "nobody"}</td>
                <td className="py-2 pr-4">{r.paid_at ? formatLagos(r.paid_at) : ""}</td>
                <td className="py-2 pr-4">{r.revisions_used} of {r.revisions_allowed}</td>
                <td className="py-2 pr-4">{r.uploads} / {r.deliverables}</td>
                <td className="py-2"><Link href={`/staff/work/${r.ticket_reference}`} className="underline">Open</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Tasks({ tasks }: { tasks: DeletionTask[] }) {
  return (
    <section className="mb-10">
      <h2 className="text-lg font-semibold">Working copies to clear <span className="font-normal text-muted">({tasks.length})</span></h2>
      <p className="mt-1 max-w-[62ch] text-sm text-muted">
        When a request is delivered, the copies on the work PC must be deleted by the due date: the folder named by the reference, the recycle bin, recent-file traces, and any chat or email copies. Sign each off when it is done.
      </p>
      {tasks.length === 0 ? <p className="mt-3 text-sm text-muted">Nothing to clear.</p> : (
        <ul className="mt-4 space-y-4">
          {tasks.map((k) => (
            <li key={k.task_id} className="rounded-xl border border-line bg-surface p-5">
              <p className="font-mono">{k.ticket_reference}{k.is_test ? " (test)" : ""} <span className="font-sans text-sm text-muted">· due {formatLagos(k.due_at)}{k.overdue ? " · OVERDUE" : ""} · {k.assigned_name ?? "unassigned"}</span></p>
              <ActionForm action={attestDeletionAction} submitLabel="Sign off: copies cleared" pendingLabel="Saving…" className="mt-3 max-w-xl">
                <input type="hidden" name="taskId" value={k.task_id} />
                <label htmlFor={`notes-${k.task_id}`} className="block text-sm">Note (optional)</label>
                <input id={`notes-${k.task_id}`} name="notes" type="text" maxLength={300} autoComplete="off" className="mt-1 w-full rounded-md border border-line bg-surface px-3 py-2" />
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

async function Content({ searchParams }: { searchParams: SearchParams }) {
  const { done } = await searchParams;
  const { supabase } = await requireStaff();
  let queue: WorkRow[] = [];
  let tasks: DeletionTask[] = [];
  let failure: string | null = null;
  try {
    [queue, tasks] = await Promise.all([loadWorkQueue(supabase), loadDeletionTasks(supabase)]);
  } catch (error) {
    failure = staffErrorMessage(error instanceof StaffDbError ? error.key : null);
  }
  return (
    <>
      {done && DONE_MESSAGES[done] && <p role="status" className="mb-6 rounded-md border border-line bg-surface px-4 py-3 text-sm">{DONE_MESSAGES[done]}</p>}
      {failure && <p role="alert" className="mb-6 rounded-md border border-line bg-surface px-4 py-3 text-sm">{failure}</p>}
      <Queue title="With the operator" hint="Paid requests waiting for documents, and requests sent back for a change. Oldest first." rows={queue.filter((r) => r.status === "in_progress")} />
      <Queue title="Sent, waiting for the customer" hint="The customer can ask for a change or confirm they saved their files." rows={queue.filter((r) => r.status === "delivered")} />
      {!failure && queue.length === 0 && <p className="mb-10 text-muted">No requests are in work. Paid requests appear here.</p>}
      <Tasks tasks={tasks} />
    </>
  );
}

export default function WorkPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <StaffShell signedIn>
      <h1 className="mb-6 text-3xl font-semibold tracking-tight">Work</h1>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </StaffShell>
  );
}
