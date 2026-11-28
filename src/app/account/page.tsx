import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageShell } from "@/components/page-shell";
import { getSessionUser } from "@/lib/auth/session";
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

  return (
    <>
      <p className="text-muted">{name}</p>
      {!customer && <p className="mt-4 rounded-md border border-line bg-surface px-4 py-3 text-sm">{m.profileMissing}</p>}
      <section className="mt-8 rounded-xl border border-dashed border-line bg-surface p-8">
        <h2 className="text-lg font-semibold">{m.emptyTitle}</h2>
        <p className="mt-2 max-w-[52ch] text-muted">{m.emptyBody}</p>
      </section>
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
