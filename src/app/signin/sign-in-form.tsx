"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/browser";
import { getMessages } from "@/lib/i18n";

type Props = { next: string; error: string | null; emailLinkEnabled: boolean };

export function SignInForm({ next, error, emailLinkEnabled }: Props) {
  const m = getMessages().signIn;
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const [googleFailed, setGoogleFailed] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  async function signInWithGoogle() {
    setGoogleFailed(false);
    setGoogleBusy(true);
    const supabase = createClient();
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo },
    });
    if (oauthError) { setGoogleFailed(true); setGoogleBusy(false); }
  }

  async function sendLink(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus("sending");
    const supabase = createClient();
    const { error: otpError } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/auth/confirm` },
    });
    setStatus(otpError ? "failed" : "sent");
  }

  const message =
    error === "callback" ? m.errorCallback : googleFailed || status === "failed" ? m.errorGeneric : null;

  return (
    <div className="stack-card w-full max-w-md p-6 sm:p-9">
      {message && (
        <p role="alert" className="mb-5 notice">
          {message}
        </p>
      )}

      <button
        type="button"
        onClick={signInWithGoogle}
        aria-busy={googleBusy}
        className="btn btn-primary press w-full"
      >
        {m.google}
      </button>

      {emailLinkEnabled && (
        <form onSubmit={sendLink} className="mt-8 border-t border-line pt-6">
          <p className="text-sm text-muted">{m.orEmail}</p>
          <label htmlFor="email" className="mt-3 block text-sm font-medium">
            {m.emailLabel}
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="field"
          />
          <button
            type="submit"
            disabled={status === "sending"}
            aria-busy={status === "sending"}
            className="btn btn-secondary btn-sm press mt-3"
          >
            {m.emailButton}
          </button>
          {status === "sent" && (
            <p role="status" className="mt-3 text-sm">
              {m.emailSent}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
