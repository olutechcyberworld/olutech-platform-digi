import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionForm } from "@/components/staff/action-form";
import { StaffShell } from "@/components/staff-shell";
import { requireStaff } from "@/lib/staff/context";
import { staffErrorMessage } from "@/lib/staff/messages";
import { StaffDbError } from "@/lib/staff/payments-db";
import { loadTeam, type TeamMember } from "@/lib/staff/team-db";
import { LANGUAGES, accessLabel } from "@/lib/staff/team";
import { formatLagos } from "@/lib/dates";
import { AccessFields } from "./access-fields";
import { registerStaffAction, resendWelcomeAction, sendTestEmailAction, setActiveAction, updateStaffAction } from "./actions";

export const metadata: Metadata = { title: "Team", robots: { index: false } };

type Search = Promise<{ done?: string; mail?: string; code?: string; released?: string; via?: string }>;

const input = "mt-1 w-full rounded-md border border-line bg-surface px-3 py-2";
const CODE = /^[A-Za-z0-9_:.\-]{1,80}$/;

const DONE: Record<string, string> = {
  registered: "The person is registered.",
  updated: "Saved.",
  activated: "The person is active again. They sign in afresh, with Google and their authenticator.",
  deactivated: "The person is deactivated and signed out. They can no longer use any staff screen.",
  resent: "Done.",
  test: "Done.",
};

function Banner({ done, mail, code, released, via }: { done?: string; mail?: string; code?: string; released?: string; via?: string }) {
  if (!done || !(done in DONE)) return null;
  const n = Number(released);
  return (
    <div role="status" className="mb-6 max-w-2xl rounded-md border border-line bg-surface px-4 py-3 text-sm">
      <p>{DONE[done]}</p>
      {mail === "sent" && <p className="mt-1">{done === "test" ? `The test email was handed to the email service${via ? ` (${via})` : ""}. Check your own inbox, and the spam folder.` : "The email was handed to the email service."}</p>}
      {mail === "failed" && (
        <p className="mt-1">
          The email was not sent{code && CODE.test(code) ? ` (${code})` : ""}.{" "}
          {code === "email_not_configured" ? "The email settings are missing or wrong on this site. See guide 0013, Part B." : "Check the email settings, then use Resend on the person's row."}
        </p>
      )}
      {Number.isInteger(n) && n > 0 && <p className="mt-1">{n} open request{n === 1 ? " was" : "s were"} handed back, so another operator of that door (or an admin) can take {n === 1 ? "it" : "them"}.</p>}
    </div>
  );
}

function Badges({ m }: { m: TeamMember }) {
  const chip = "rounded-full border border-line px-2.5 py-0.5 text-xs";
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {m.isAdmin && <span className={chip}>Admin: everything</span>}
      {m.access.map((a) => <span key={`${a.role}${a.door}`} className={chip}>{accessLabel(a)}</span>)}
      {!m.active && <span className={chip}>Inactive</span>}
      {m.active && !m.hasSignedIn && <span className={chip}>Has not signed in yet</span>}
    </div>
  );
}

function Person({ m }: { m: TeamMember }) {
  const welcome = m.welcomeSentAt ? `Welcome email sent ${formatLagos(m.welcomeSentAt)}` : m.welcomeError ? `Welcome email not sent (${m.welcomeError})` : "Welcome email not sent yet";
  return (
    <li className="rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">{m.fullName ?? m.email}{m.isSelf && <span className="ml-2 text-sm font-normal text-muted">(you)</span>}</p>
        <p className="text-sm text-muted">{m.email}</p>
      </div>
      <Badges m={m} />
      <p className="mt-2 text-sm text-muted">{welcome}. Languages: {m.languages.map((c) => LANGUAGES.find((l) => l.code === c)?.label ?? c).join(", ")}.</p>

      {!m.isSelf && (
        <div className="mt-4 flex flex-wrap items-start gap-3 text-sm">
          <details className="w-full">
            <summary className="cursor-pointer font-medium underline underline-offset-4">Change name, access or languages</summary>
            <ActionForm action={updateStaffAction} submitLabel="Save changes" pendingLabel="Saving…" className="mt-3 max-w-xl">
              <input type="hidden" name="staffId" value={m.id} />
              <label htmlFor={`name-${m.id}`} className="block text-sm">Full name</label>
              <input id={`name-${m.id}`} name="fullName" defaultValue={m.fullName ?? ""} maxLength={100} autoComplete="off" className={input} />
              <AccessFields idPrefix={`edit-${m.id}`} isAdmin={m.isAdmin} access={m.access} languages={m.languages} />
              <p className="mt-3 text-sm text-muted">If the access changes, the person is emailed. Taking a door away hands that person&rsquo;s open requests in it back to the door&rsquo;s other operators and the admins.</p>
            </ActionForm>
          </details>
          <ActionForm action={resendWelcomeAction} submitLabel="Resend welcome email" pendingLabel="Sending…" buttonClassName="rounded-md border border-line px-3 py-2 text-sm font-medium hover:border-ink disabled:opacity-60">
            <input type="hidden" name="staffId" value={m.id} />
          </ActionForm>
          <ActionForm action={setActiveAction} submitLabel={m.active ? "Deactivate" : "Reactivate"} pendingLabel="Saving…" buttonClassName="rounded-md border border-line px-3 py-2 text-sm font-medium hover:border-ink disabled:opacity-60">
            <input type="hidden" name="staffId" value={m.id} />
            <input type="hidden" name="active" value={m.active ? "false" : "true"} />
          </ActionForm>
        </div>
      )}
    </li>
  );
}

async function Content({ search }: { search: Search }) {
  const { supabase, staff } = await requireStaff();
  const q = await search;
  let team: TeamMember[] = [];
  try {
    team = await loadTeam(supabase);
  } catch (error) {
    return <p role="alert" className="max-w-xl rounded-md border border-line bg-surface px-4 py-3 text-sm">{staffErrorMessage(error instanceof StaffDbError ? error.key : null)} {staff.role !== "admin" && "This page is for admins."}</p>;
  }
  return (
    <>
      <Banner {...q} />
      <section className="max-w-2xl rounded-xl border border-line bg-surface p-6">
        <h2 className="text-lg font-semibold">Register a staff member</h2>
        <p className="mt-1 text-sm text-muted">They are emailed what they hold, what they can do and how to sign in. They sign in with the Google account of this address, so use an address they own.</p>
        <ActionForm action={registerStaffAction} submitLabel="Register and send welcome email" pendingLabel="Registering…" className="mt-4">
          <label htmlFor="reg-name" className="block text-sm">Full name</label>
          <input id="reg-name" name="fullName" maxLength={100} autoComplete="off" className={input} />
          <label htmlFor="reg-email" className="mt-3 block text-sm">Email address (the Google account they will sign in with)</label>
          <input id="reg-email" name="email" type="email" maxLength={254} autoComplete="off" className={input} />
          <AccessFields idPrefix="reg" />
        </ActionForm>
      </section>

      <section className="mt-10">
        <h2 className="text-lg font-semibold">Team ({team.length})</h2>
        <ul className="mt-4 grid max-w-3xl gap-4">{team.map((m) => <Person key={m.id} m={m} />)}</ul>
      </section>

      <section className="mt-10 max-w-2xl rounded-xl border border-line bg-surface p-6">
        <h2 className="text-lg font-semibold">Check the email service</h2>
        <p className="mt-1 text-sm text-muted">Sends one test email to your own address ({staff.email}), so you can confirm that the sending domain works before inviting anyone.</p>
        <ActionForm action={sendTestEmailAction} submitLabel="Send a test email to me" pendingLabel="Sending…" buttonClassName="mt-3 rounded-md border border-line px-4 py-2.5 text-sm font-medium hover:border-ink disabled:opacity-60"><span /></ActionForm>
      </section>
    </>
  );
}

export default function TeamPage({ searchParams }: { searchParams: Search }) {
  return (
    <StaffShell signedIn>
      <h1 className="mb-2 text-3xl font-semibold tracking-tight">Team</h1>
      <p className="mb-6 max-w-2xl text-muted">Who may do what, in which door. Only admins see this page.</p>
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Content search={searchParams} />
      </Suspense>
    </StaffShell>
  );
}
