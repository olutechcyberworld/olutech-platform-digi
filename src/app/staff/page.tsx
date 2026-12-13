import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { StaffShell } from "@/components/staff-shell";
import { requireStaff } from "@/lib/staff/context";
import { staffErrorMessage } from "@/lib/staff/messages";
import { loadDeletionTasks, loadWorkQueue, type DeletionTask, type WorkRow } from "@/lib/documents/db";
import { loadQueue, StaffDbError, type QueueRow } from "@/lib/staff/payments-db";
import { loadMyAccess } from "@/lib/staff/team-db";
import { accessLabel, type AccessItem } from "@/lib/staff/team";

export const metadata: Metadata = { title: "Staff", robots: { index: false } };

async function Content() {
  const { supabase, staff } = await requireStaff();
  let queue: QueueRow[] = [];
  let work: WorkRow[] = [];
  let tasks: DeletionTask[] = [];
  let failure: string | null = null;
  let access: AccessItem[] = [];
  // A reviewer has no payments or work to see: the database refuses those lists to them, so they are not asked for.
  const isReviewer = staff.role === "reviewer";
  try {
    if (staff.role !== "admin") access = await loadMyAccess(supabase);
    if (!isReviewer) [queue, work, tasks] = await Promise.all([loadQueue(supabase), loadWorkQueue(supabase), loadDeletionTasks(supabase)]);
  } catch (error) {
    failure = staffErrorMessage(error instanceof StaffDbError ? error.key : null);
  }
  const count = (status: string) => queue.filter((r) => r.status === status).length;

  return (
    <>
      <p className="text-muted">
        Signed in as {staff.name}. {staff.role === "admin" ? "You are an admin: you hold every role in both doors." : access.length > 0 ? `You hold: ${access.map(accessLabel).join("; ")}.` : ""}
      </p>
      {failure && <p role="alert" className="mt-4 rounded-md border border-line bg-surface px-4 py-3 text-sm">{failure}</p>}
      {isReviewer && (
        <section className="mt-8 max-w-xl rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">Review</h2>
          <p className="mt-2 text-sm text-muted">Reviewers check the wording and translations of a service before it is published. That screen comes with the template manager, so there is nothing to review yet.</p>
        </section>
      )}
      {staff.role === "admin" && (
        <section className="mt-8 max-w-xl rounded-xl border border-line bg-surface p-6">
          <h2 className="text-lg font-semibold">Team</h2>
          <p className="mt-2 text-sm text-muted">Register staff, choose their roles and doors, and see who has signed in.</p>
          <div className="mt-5 text-sm font-medium"><Link href="/staff/team" className="rounded-md bg-signal px-4 py-2.5 text-on-signal hover:opacity-90">Open team</Link></div>
        </section>
      )}
      {!isReviewer && (<>
      <section className="mt-8 max-w-xl rounded-xl border border-line bg-surface p-6">
        <h2 className="text-lg font-semibold">Payments</h2>
        <ul className="mt-3 space-y-1 text-sm">
          <li>{count("awaiting_confirmation")} waiting for you to confirm</li>
          <li>{count("pending")} not yet claimed by the customer</li>
          <li>{count("underpaid")} underpaid{queue.some((r) => r.refund_status !== null) ? `, ${queue.filter((r) => r.refund_status !== null).length} asking for a refund` : ""}</li>
          <li>{count("expired")} expired and open to reopening</li>
        </ul>
        <div className="mt-5 flex flex-wrap gap-3 text-sm font-medium">
          <Link href="/staff/payments" className="rounded-md bg-signal px-4 py-2.5 text-on-signal hover:opacity-90">Open payments</Link>
          <Link href="/staff/reconciliation" className="rounded-md border border-line px-4 py-2.5 hover:border-ink">Reconciliation</Link>
        </div>
      </section>
      <section className="mt-6 max-w-xl rounded-xl border border-line bg-surface p-6">
        <h2 className="text-lg font-semibold">Work</h2>
        <ul className="mt-3 space-y-1 text-sm">
          <li>{work.filter((r) => r.status === "in_progress").length} with the operator</li>
          <li>{work.filter((r) => r.status === "delivered").length} sent, waiting for the customer</li>
          <li>{tasks.length} working copies to clear{tasks.some((k) => k.overdue) ? `, ${tasks.filter((k) => k.overdue).length} overdue` : ""}</li>
        </ul>
        <div className="mt-5 text-sm font-medium"><Link href="/staff/work" className="rounded-md bg-signal px-4 py-2.5 text-on-signal hover:opacity-90">Open work</Link></div>
      </section>
      </>)}
    </>
  );
}

export default function StaffHomePage() {
  return (
    <StaffShell signedIn>
      <h1 className="mb-2 text-3xl font-semibold tracking-tight">Staff</h1>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Content />
      </Suspense>
    </StaffShell>
  );
}
