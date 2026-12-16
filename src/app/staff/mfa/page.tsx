import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AuthSkeleton } from "@/components/skeletons";
import { StaffShell } from "@/components/staff-shell";
import { getStaffContext } from "@/lib/staff/context";
import { sessionEndedPath } from "@/lib/staff/session";
import { MfaPanel } from "./mfa-panel";

export const metadata: Metadata = { title: "Two-step verification", robots: { index: false } };

async function Content() {
  const { state } = await getStaffContext();
  if (state.state === "anonymous") redirect("/staff/signin");
  if (state.state === "not_staff") redirect("/staff/signin?error=not_staff");
  if (state.state === "ready") redirect("/staff");
  if (state.state === "session_ended") redirect(sessionEndedPath(state.reason));
  return state.state === "needs_verification" ? <MfaPanel mode="verify" factorId={state.factorId} /> : <MfaPanel mode="enrol" />;
}

export default function MfaPage() {
  return (
    <StaffShell>
      <h1 className="page-title">Two-step verification</h1>
      <p className="mt-3 mb-8 max-w-[56ch] text-muted">The staff area stays closed until you enter a code from your authenticator app.</p>
      <Suspense fallback={<AuthSkeleton />}>
        <Content />
      </Suspense>
    </StaffShell>
  );
}
