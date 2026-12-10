"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/browser";

type Enrolment = { factorId: string; qr: string; secret: string };

/** Two-step verification with an authenticator app (a time-based one-time code), through Supabase's MFA. */
export function MfaPanel({ mode, factorId }: { mode: "enrol" | "verify"; factorId?: string }) {
  const router = useRouter();
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function startEnrolment() {
    setBusy(true);
    setMessage(null);
    const supabase = createClient();
    // Remove a half-finished setup from an earlier attempt, so the new one is not refused for a repeated name.
    const { data: existing } = await supabase.auth.mfa.listFactors();
    for (const f of existing?.all ?? []) {
      if (f.factor_type === "totp" && f.status !== "verified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: `Authenticator ${new Date().toISOString().slice(0, 16)}` });
    setBusy(false);
    if (error || !data) {
      setMessage("We could not start the setup. Check that authenticator codes are switched on for the project, then try again.");
      return;
    }
    setEnrolment({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }

  async function submitCode(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = enrolment?.factorId ?? factorId;
    if (!id) return;
    setBusy(true);
    setMessage(null);
    // The server checks the code, so that it sees the moment the person proves themselves and starts the staff session.
    const reply = await fetch("/staff/mfa/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ factorId: id, code: code.replace(/\s/g, "") }),
    }).catch(() => null);
    const result = reply ? ((await reply.json().catch(() => null)) as { ok?: boolean; reason?: string } | null) : null;
    if (!result?.ok) {
      setBusy(false);
      setMessage(
        result?.reason === "session"
          ? "The code was right, but the staff session could not be started. Please try again, and tell the admin if it keeps failing."
          : "That code was not accepted. Wait for a new code in your app and try again.",
      );
      return;
    }
    // The new session cookies are already set, so the server renders the staff area for an aal2 session.
    router.replace("/staff");
    router.refresh();
  }

  const showCode = mode === "verify" || enrolment !== null;

  return (
    <div className="max-w-md">
      {mode === "enrol" && !enrolment && (
        <>
          <p className="text-sm text-muted">
            Staff accounts need two-step verification. Install an authenticator app on your phone (for example Google Authenticator or Microsoft Authenticator), then press the button to get a code to scan.
          </p>
          <button type="button" onClick={startEnrolment} disabled={busy} className="mt-4 rounded-md bg-signal px-5 py-3 text-base font-medium text-on-signal hover:opacity-90 disabled:opacity-60">
            {busy ? "Starting…" : "Set up authenticator"}
          </button>
        </>
      )}

      {enrolment && (
        <div className="mb-6">
          <p className="text-sm">Scan this with your authenticator app, then enter the 6-digit code it shows.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data: SVG returned by the sign-in service, not a hosted image */}
          <img src={enrolment.qr} alt="Authenticator setup code" className="mt-3 h-48 w-48 rounded-md border border-line bg-white p-2" />
          <p className="mt-3 text-sm text-muted">Cannot scan? Enter this key in the app instead:</p>
          <p className="mt-1 break-all font-mono text-sm">{enrolment.secret}</p>
        </div>
      )}

      {showCode && (
        <form onSubmit={submitCode} noValidate>
          <label htmlFor="code" className="block text-sm font-medium">{mode === "verify" ? "Code from your authenticator app" : "6-digit code"}</label>
          <input id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)}
            className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2.5 font-mono text-lg tracking-widest" />
          <button type="submit" disabled={busy || code.replace(/\s/g, "").length < 6} className="mt-4 rounded-md bg-signal px-5 py-3 text-base font-medium text-on-signal hover:opacity-90 disabled:opacity-60">
            {busy ? "Checking…" : mode === "verify" ? "Verify" : "Finish setup"}
          </button>
        </form>
      )}

      {message && <p role="alert" className="mt-4 rounded-md border border-line bg-surface px-4 py-3 text-sm">{message}</p>}
    </div>
  );
}
