import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { CafeArt } from "@/components/door-art";
import { Icon } from "@/components/icons";
import { PendingMark } from "@/components/pending-link";
import { MiniProgress } from "@/components/progress-rail";
import { AccountSkeleton } from "@/components/skeletons";
import { StatusBadge } from "@/components/status-badge";
import { getSessionUser } from "@/lib/auth/session";
import { formatLagos } from "@/lib/dates";
import { getMessages } from "@/lib/i18n";
import { fill } from "@/lib/i18n/fill";
import { stepsFinished } from "@/lib/requests/track";
import { statusLabel } from "@/lib/status";

export const metadata: Metadata = { title: "Your account", robots: { index: false } };

type Row = { reference: string; summary: string | null; status: string; created_at: string };

/** What each status asks of the customer: they act (pay, check what was delivered), we work, or it is over. */
const GROUP_OF: Record<string, "action" | "progress" | "finished"> = {
  awaiting_payment: "action", delivered: "action",
  new: "progress", awaiting_customer: "progress", in_progress: "progress", in_review: "progress", on_hold: "progress",
  completed: "finished", closed: "finished", expired: "finished",
};

function RequestRow({ r }: { r: Row }) {
  const a = getMessages().account;
  const track = getMessages().services.request.track;
  const finished = stepsFinished({ ticketStatus: r.status, paymentStatus: null, purged: false });
  const names = [track.payment, track.preparing, track.delivered, track.completed];
  return (
    <li>
      <Link href={`/account/requests/${r.reference}`} className="group grid gap-x-6 gap-y-3 px-5 py-4 hover:bg-wash md:grid-cols-[minmax(0,1fr)_7.5rem_18rem] md:items-center">
        <span className="min-w-0">
          <span className="block font-mono text-lg font-semibold tracking-wide">{r.reference}</span>
          {r.summary ? <span className="block truncate text-sm text-muted">{r.summary}</span> : null}
        </span>
        <span>
          {finished !== null && <MiniProgress finished={finished} summary={`${fill(a.stepOf, { n: String(Math.min(finished + 1, 4)) })}: ${names[Math.min(finished, 3)]}`} />}
        </span>
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted md:justify-end">
          <StatusBadge status={r.status}>{statusLabel(r.status)}</StatusBadge>
          <span className="tabular-nums">{formatLagos(r.created_at)}</span>
          <PendingMark />
        </span>
      </Link>
    </li>
  );
}

async function AccountContent() {
  const m = getMessages().account;
  const { supabase, user } = await getSessionUser();
  if (!user) redirect("/signin?next=/account");

  // Row-level security limits these queries to the signed-in customer's own rows.
  const { data: customer } = await supabase.from("customers").select("full_name, email").maybeSingle();
  const { data } = await supabase.from("tickets").select("reference, summary, status, created_at").order("created_at", { ascending: false }).limit(20);
  const requests = (data ?? []) as Row[];

  if (requests.length === 0) {
    return (
      <>
        {!customer && <p role="note" className="notice mb-6">{m.profileMissing}</p>}
        <section className="stack-card grid items-center gap-8 p-8 sm:grid-cols-[1fr_auto] sm:p-10">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight">{m.emptyTitle}</h2>
            <p className="mt-2 max-w-[48ch] text-muted">{m.emptyBody}</p>
            <Link href="/#doors" className="btn btn-primary press mt-6">{getMessages().home.browse}<PendingMark /></Link>
          </div>
          <CafeArt className="hidden h-32 w-44 text-signal sm:block" />
        </section>
      </>
    );
  }

  const groups = (["action", "progress", "finished"] as const).map((g) => ({ g, rows: requests.filter((r) => (GROUP_OF[r.status] ?? "progress") === g) })).filter((x) => x.rows.length > 0);
  const hints = { action: m.actionHint, progress: m.progressHint, finished: "" };
  return (
    <>
      {!customer && <p role="note" className="notice mb-6">{m.profileMissing}</p>}
      <div className="grid gap-10">
        {groups.map(({ g, rows }, gi) => (
          <section key={g} aria-labelledby={`g-${g}`} className="rise" style={{ "--i": gi } as React.CSSProperties}>
            <div className="flex flex-wrap items-baseline gap-x-4">
              <h2 id={`g-${g}`} className="font-display text-xl font-bold tracking-tight">{m.groups[g]} <span className="font-sans text-base font-medium text-muted">({rows.length})</span></h2>
              {hints[g] && <p className="text-sm text-muted">{hints[g]}</p>}
            </div>
            <ul className={`stack-card mt-3 divide-y divide-line overflow-hidden ${g === "action" ? "border-l-4 border-l-sun" : ""}`}>
              {rows.map((r) => <RequestRow key={r.reference} r={r} />)}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}

export default function AccountPage() {
  const m = getMessages();
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="page-title">{m.services.request.yourRequests}</h1>
        <Link href="/#doors" className="btn btn-primary press"><Icon name="plus" size={18} />{m.account.nav.newRequest}<PendingMark /></Link>
      </div>
      <div className="mt-8">
        <Suspense fallback={<AccountSkeleton />}>
          <AccountContent />
        </Suspense>
      </div>
    </>
  );
}
