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

  async function signInWithGoogle() {
    setGoogleFailed(false);
    const supabase = createClient();
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo },
    });
    if (oauthError) setGoogleFailed(true);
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
    <div className="max-w-md">
      {message && (
        <p role="alert" className="mb-5 rounded-md border border-line bg-surface px-4 py-3 text-sm">
          {message}
        </p>
      )}

      <button
        type="button"
        onClick={signInWithGoogle}
        className="w-full rounded-md bg-signal px-5 py-3 text-base font-medium text-on-signal hover:opacity-90"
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
            className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2.5"
          />
          <button
            type="submit"
            disabled={status === "sending"}
            className="mt-3 rounded-md border border-ink px-4 py-2.5 text-sm font-medium disabled:opacity-60"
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
