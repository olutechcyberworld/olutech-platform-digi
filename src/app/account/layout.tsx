import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { Skeleton } from "@/components/skeletons";
import { getSessionUser } from "@/lib/auth/session";
import { getMessages } from "@/lib/i18n";

async function AccountUser() {
  const { supabase, user } = await getSessionUser();
  if (!user) return null;
  // Row-level security limits this to the signed-in customer's own row.
  const { data: customer } = await supabase.from("customers").select("full_name, email").maybeSingle();
  const name = customer?.full_name ?? customer?.email ?? user.email ?? "";
  const email = customer?.email ?? user.email ?? "";
  const initial = (name.trim()[0] ?? "?").toUpperCase();
  return (
    <div className="flex items-center gap-3 px-3">
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-mint font-display font-bold text-signal">{initial}</span>
      <span className="min-w-0 leading-tight">
        <span className="block text-xs text-muted">{getMessages().account.signedInAs}</span>
        <span className="block truncate text-sm font-semibold">{name}</span>
        {email && email !== name && <span className="block truncate text-xs text-muted">{email}</span>}
      </span>
    </div>
  );
}

function UserSkeleton() {
  return <div className="flex items-center gap-3 px-3" aria-hidden><Skeleton className="size-9 rounded-full" /><span className="grid flex-1 gap-2"><Skeleton className="skeleton-line w-20" /><Skeleton className="skeleton-line w-32" /></span></div>;
}

export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell user={<Suspense fallback={<UserSkeleton />}><AccountUser /></Suspense>}>
      {children}
    </AppShell>
  );
}
