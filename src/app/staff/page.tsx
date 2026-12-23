import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { StaffHomeSkeleton } from "@/components/skeletons";
import { StaffShell } from "@/components/staff-shell";
import { formatLagos } from "@/lib/dates";
import { formatMinor } from "@/lib/money";
import { requireStaff } from "@/lib/staff/context";
import { staffErrorMessage } from "@/lib/staff/messages";
import { loadDeletionTasks, loadWorkQueue, type DeletionTask, type WorkRow } from "@/lib/documents/db";
import { loadQueue, StaffDbError, type QueueRow } from "@/lib/staff/payments-db";
import { loadMyAccess } from "@/lib/staff/team-db";
import { rolesLabel, type TeamRole } from "@/lib/staff/team";

export const metadata: Metadata = { title: "Staff", robots: { index: false } };

/** One number a staff member comes here for, with what to do about it. A tile that needs action is marked with the accent. */
function Kpi({ n, label, href, hot = false }: { n: number; label: string; href: string; hot?: boolean }) {
  return (
    <Link href={href} className={`stack-card group block p-4 transition-colors hover:border-ink sm:p-5 ${hot && n > 0 ? "border-t-4 border-t-sun" : ""}`}>
      <p className="font-display text-4xl font-bold leading-none tabular-nums">{n}</p>
      <p className="mt-3 text-sm font-medium">{label}</p>
    </Link>
  );
}

async function Content() {
  const { supabase, staff } = await requireStaff();
  let queue: QueueRow[] = [];
  let work: WorkRow[] = [];
  let tasks: DeletionTask[] = [];
  let failure: string | null = null;
  let access: TeamRole[] = [];
  // A reviewer has no payments or work to see: the database refuses those lists to them, so they are not asked for.
  const isReviewer = staff.role === "reviewer";
  try {
    if (staff.role !== "admin") access = await loadMyAccess(supabase);
    if (!isReviewer) [queue, work, tasks] = await Promise.all([loadQueue(supabase), loadWorkQueue(supabase), loadDeletionTasks(supabase)]);
  } catch (error) {
    failure = staffErrorMessage(error instanceof StaffDbError ? error.key : null);
  }
  const count = (status: string) => queue.filter((r) => r.status === status).length;

  const waiting = queue.filter((r) => r.status === "awaiting_confirmation").sort((x, y) => String(x.claimed_paid_at).localeCompare(String(y.claimed_paid_at)));
  const refunds = queue.filter((r) => r.refund_status !== null).length;
  const overdue = tasks.filter((k) => k.overdue).length;

  return (
    <>
      <p className="text-muted">
        Signed in as {staff.name}. {staff.role === "admin" ? "You are an admin: you hold every role." : access.length > 0 ? `You hold: ${rolesLabel(access)}.` : ""}
      </p>
      {failure && <p role="alert" className="notice mt-4">{failure}</p>}

      {!isReviewer && (
        <>
          <section aria-label="What needs you" className="rise mt-8 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <Kpi n={count("awaiting_confirmation")} label="payments waiting for you to confirm" href="/staff/payments" hot />
            <Kpi n={count("underpaid")} label={refunds > 0 ? `underpaid, ${refunds} asking for a refund` : "underpaid"} href="/staff/payments" hot />
            <Kpi n={work.filter((r) => r.status === "in_progress").length} label="requests with the operator" href="/staff/work" />
            <Kpi n={tasks.length} label={overdue > 0 ? `working copies to clear, ${overdue} overdue` : "working copies to clear"} href="/staff/work" hot={overdue > 0} />
          </section>

          <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] xl:items-start">
            <section aria-labelledby="waiting-h" className="stack-card rise overflow-hidden" style={{ "--i": 1 } as React.CSSProperties}>
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5">
                <h2 id="waiting-h" className="section-title">Waiting for you to confirm</h2>
                <Link href="/staff/payments" className="btn btn-primary btn-sm">Open payments</Link>
              </div>
              {waiting.length === 0 ? (
                <p className="px-5 py-8 text-sm text-muted">Nothing is waiting. Payments appear here when a customer says they have paid.</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="data-table min-w-[34rem]">
                    <thead><tr><th className="px-5 py-2">Payment</th><th className="py-2 pr-4">Paid from</th><th className="py-2 pr-4 text-right">Says they sent</th><th className="py-2 pr-5">When</th></tr></thead>
                    <tbody>
                      {waiting.slice(0, 6).map((r) => (
                        <tr key={r.payment_id}>
                          <td className="px-5 py-3 font-mono font-semibold">{r.payment_reference}{r.is_test ? " (test)" : ""}</td>
                          <td className="py-3 pr-4">{r.sender_name ?? "—"}</td>
                          <td className="py-3 pr-4 text-right font-mono tabular-nums">{r.amount_claimed_minor === null ? "—" : formatMinor(r.amount_claimed_minor, r.currency)}</td>
                          <td className="py-3 pr-5 text-muted">{r.claimed_paid_at ? formatLagos(r.claimed_paid_at) : "—"}{r.claim_overdue ? " (overdue)" : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <div className="grid gap-6">
              <section className="stack-card rise p-5" style={{ "--i": 2 } as React.CSSProperties}>
                <h2 className="section-title">Work</h2>
                <p className="mt-2 text-sm text-muted">{work.filter((r) => r.status === "delivered").length} sent and waiting for the customer.</p>
                <div className="mt-4 flex flex-wrap gap-3"><Link href="/staff/work" className="btn btn-secondary btn-sm">Open work</Link><Link href="/staff/reconciliation" className="btn btn-secondary btn-sm">Reconciliation</Link></div>
              </section>
              {staff.role === "admin" && (
                <section className="stack-card rise p-5" style={{ "--i": 3 } as React.CSSProperties}>
                  <h2 className="section-title">Team</h2>
                  <p className="mt-2 text-sm text-muted">Register staff, choose their roles, and see who has signed in.</p>
                  <div className="mt-4"><Link href="/staff/team" className="btn btn-secondary btn-sm">Open team</Link> <Link href="/staff/services" className="btn btn-secondary btn-sm">Services and prices</Link></div>
                </section>
              )}
            </div>
          </div>
        </>
      )}

      {isReviewer && (
        <section className="stack-card mt-8 max-w-xl p-6">
          <h2 className="section-title">Review</h2>
          <p className="mt-2 text-sm text-muted">Reviewers check the wording and translations of a service before it is published. That screen comes with the template manager, so there is nothing to review yet.</p>
        </section>
      )}
    </>
  );
}

export default function StaffHomePage() {
  return (
    <StaffShell signedIn>
      <h1 className="page-title">Staff</h1>
      <Suspense fallback={<StaffHomeSkeleton />}>
        <Content />
      </Suspense>
    </StaffShell>
  );
}
