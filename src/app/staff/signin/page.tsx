import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { StaffShell } from "@/components/staff-shell";
import { getSessionUser } from "@/lib/auth/session";
import { StaffSignInButton } from "./staff-signin-button";

export const metadata: Metadata = { title: "Staff sign in", robots: { index: false } };
type SearchParams = Promise<{ error?: string; ended?: string }>;

const ENDED: Record<string, string> = {
  idle: "You were signed out because the staff area was left inactive for too long. Sign in again to continue.",
  limit: "You were signed out because staff sign-ins have a time limit. Sign in again to continue.",
  none: "Your staff session had ended, so you were signed out. Sign in again to continue.",
};

async function Content({ searchParams }: { searchParams: SearchParams }) {
  const { error, ended } = await searchParams;
  const { user } = await getSessionUser();

  if (user && error === "not_staff") {
    return (
      <div className="max-w-md">
        <p role="alert" className="rounded-md border border-line bg-surface px-4 py-3 text-sm">
          This Google account is not registered as staff, or the staff record is switched off. Sign out and use your staff account. An admin adds staff accounts.
        </p>
        <form action="/auth/signout" method="post" className="mt-4">
          <button type="submit" className="rounded-md border border-ink px-4 py-2.5 text-sm font-medium">Sign out</button>
        </form>
      </div>
    );
  }
  if (user) redirect("/staff");
  return (
    <>
      {ended && ENDED[ended] && <p role="status" className="mb-4 max-w-md rounded-md border border-line bg-surface px-4 py-3 text-sm">{ENDED[ended]}</p>}
      <StaffSignInButton />
    </>
  );
}

export default function StaffSignInPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <StaffShell>
      <h1 className="text-3xl font-semibold tracking-tight">Staff sign in</h1>
      <p className="mt-3 mb-8 max-w-[56ch] text-muted">Use the Google account your admin registered for you. You will then be asked for a code from your authenticator app.</p>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </StaffShell>
  );
}
