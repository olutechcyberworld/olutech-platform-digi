import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageShell } from "@/components/page-shell";
import { getSessionUser } from "@/lib/auth/session";
import { formatLagos } from "@/lib/dates";
import { getMessages } from "@/lib/i18n";

export const metadata: Metadata = { title: "Your account", robots: { index: false } };

async function AccountContent() {
  const m = getMessages().account;
  const { supabase, user } = await getSessionUser();
  if (!user) redirect("/signin?next=/account");

  // Row-level security limits this query to the signed-in customer's own row.
  const { data: customer } = await supabase
    .from("customers")
    .select("full_name, email")
    .maybeSingle();

  const name = customer?.full_name ?? customer?.email ?? user.email ?? "";

  // Also limited to this customer's own tickets by row-level security.
  const { data: requests } = await supabase
    .from("tickets")
    .select("reference, summary, status, created_at")
    .order("created_at", { ascending: false })
    .limit(20);

  return (
    <>
      <p className="text-muted">{name}</p>
      {!customer && <p className="mt-4 rounded-md border border-line bg-surface px-4 py-3 text-sm">{m.profileMissing}</p>}
      {requests && requests.length > 0 ? (
        <section className="mt-8">
          <h2 className="text-lg font-semibold">{getMessages().services.request.yourRequests}</h2>
          <ul className="mt-3 divide-y divide-line rounded-xl border border-line bg-surface">
            {requests.map((r) => (
              <li key={r.reference as string}>
                <Link href={`/account/requests/${r.reference}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-4 hover:bg-paper">
                  <span><span className="font-mono">{r.reference}</span>{r.summary ? ` · ${r.summary}` : ""}</span>
                  <span className="text-sm text-muted">{String(r.status).replaceAll("_", " ")} · {formatLagos(r.created_at as string)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <section className="mt-8 rounded-xl border border-dashed border-line bg-surface p-8">
          <h2 className="text-lg font-semibold">{m.emptyTitle}</h2>
          <p className="mt-2 max-w-[52ch] text-muted">{m.emptyBody}</p>
        </section>
      )}
      <form action="/auth/signout" method="post" className="mt-8">
        <button type="submit" className="rounded-md border border-ink px-4 py-2.5 text-sm font-medium">
          {getMessages().nav.signOut}
        </button>
      </form>
    </>
  );
}

export default function AccountPage() {
  const m = getMessages().account;
  return (
    <PageShell>
      <h1 className="text-3xl font-semibold tracking-tight">{m.title}</h1>
      <div className="mt-2">
        <Suspense fallback={<p className="text-muted">Loading…</p>}>
          <AccountContent />
        </Suspense>
      </div>
    </PageShell>
  );
}
