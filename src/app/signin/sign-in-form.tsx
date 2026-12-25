"use client";

import Image from "next/image";
import Link from "next/link";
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
  const [tab, setTab] = useState<"google" | "email">("google");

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

  // Wide screens show one method at a time, chosen by the tabs. Phones show both, one under the other.
  const byEmail = emailLinkEnabled && tab === "email";
  const brand = getMessages().brandParts;

  return (
    <div className="w-full max-w-lg rounded-[20px] border border-line bg-surface p-6 text-ink shadow-lift sm:p-9 lg:bg-surface/80 lg:backdrop-blur-xl">
      <Link href="/" className="mb-5 flex items-center justify-center gap-3 lg:hidden">
        <Image src="/brand/olutech-symbol.png" alt="" width={34} height={40} unoptimized />
        <span className="leading-tight"><span className="block font-display text-lg font-extrabold">{brand.company}</span><span className="block text-sm text-muted">{brand.product}</span></span>
      </Link>
      <div className="max-lg:text-center">
        <p className="text-sm font-semibold text-muted max-lg:hidden">{m.access}</p>
        <h1 className="mt-1 font-display text-2xl font-extrabold leading-tight lg:text-3xl">
          <span className="lg:hidden">{m.phoneTitle}</span>
          <span className="max-lg:hidden">{emailLinkEnabled ? m.choose : m.title}</span>
        </h1>
        <p className="mt-2 text-muted lg:hidden">{emailLinkEnabled ? m.phoneLead : m.phoneLeadGoogle}</p>
      </div>

      {emailLinkEnabled && (
        <div role="group" aria-label={m.method} className="relative mt-6 grid grid-cols-2 rounded-control bg-wash p-1 max-lg:hidden">
          <span aria-hidden className={`absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-control bg-surface shadow-sm transition-transform duration-300 motion-reduce:transition-none ${byEmail ? "translate-x-full" : ""}`} />
          {(["google", "email"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={`relative min-h-11 font-bold ${tab === k ? "" : "text-muted"}`}>{k === "google" ? m.tabGoogle : m.tabEmail}</button>
          ))}
        </div>
      )}

      {message && <p role="alert" className="notice mt-5">{message}</p>}

      {emailLinkEnabled && (
        <form onSubmit={sendLink} className={`mt-6 ${byEmail ? "" : "lg:hidden"}`}>
          <p className="text-muted max-lg:hidden">{m.emailNote}</p>
          <label htmlFor="email" className="block text-sm font-medium lg:mt-4">{m.emailLabel}</label>
          <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="field" />
          <button type="submit" disabled={status === "sending"} aria-busy={status === "sending"} className="btn btn-primary press mt-4 w-full">{m.emailButton}</button>
          {status === "sent" && <p role="status" className="mt-3 text-sm">{m.emailSent}</p>}
        </form>
      )}

      {emailLinkEnabled && (
        <p className="mt-5 flex items-center gap-3 text-sm text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line lg:hidden">{m.or}</p>
      )}

      <div className={`mt-5 lg:mt-6 ${byEmail ? "lg:hidden" : ""}`}>
        <p className="text-muted max-lg:hidden">{m.googleNote}</p>
        <button type="button" onClick={signInWithGoogle} aria-busy={googleBusy} disabled={googleBusy} className="btn btn-secondary press min-h-13 w-full lg:mt-5">
          <span aria-hidden className="grid size-7 flex-none place-items-center rounded-full bg-white">
            <Image src="/brand/google-g.png" alt="" width={18} height={18} unoptimized />
          </span>
          {m.google}
        </button>
        {googleBusy && <p role="status" className="mt-3 text-sm text-muted">{m.opening}</p>}
      </div>

      <p className="mt-5 text-center text-sm text-muted lg:hidden">{m.newHere}</p>
    </div>
  );
}
