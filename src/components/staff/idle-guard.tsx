"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { clock, idleState, PING_EVERY_MS, type IdleState } from "@/lib/staff/idle";

const STORAGE_KEY = "dh-staff-last-activity";
const DEFAULT_IDLE_SECONDS = 600;

type KeepAlive = { live?: boolean; idleSeconds?: number; limitSecondsLeft?: number; unavailable?: boolean };

/**
 * Near the end of the total time limit it asks for an authenticator code in place, so a person who is working keeps their
 * place and loses nothing. Otherwise it asks "are you still there?" when a staff member has been inactive for a while, and signs them out if there is no
 * answer. The real limit is enforced by the database, so this is the friendly front of it: it warns first, extends the
 * session while the person is working, and ends it a little ahead of the database so nothing fails by surprise.
 * Activity in any open staff tab counts for all of them.
 */
export function StaffIdleGuard() {
  const [state, setState] = useState<IdleState>({ phase: "active", secondsLeft: DEFAULT_IDLE_SECONDS });
  const config = useRef({ idleSeconds: DEFAULT_IDLE_SECONDS, limitDeadlineMs: Number.POSITIVE_INFINITY });
  const lastActivity = useRef(0);
  const lastPing = useRef(0);
  const warning = useRef(false);
  const ended = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const endSession = useCallback((reason: "idle" | "limit" | "none") => {
    if (ended.current) return;
    ended.current = true;
    // A full page load on purpose: this address is a route that signs the person out, not a page of the app.
    window.location.assign(new URL(`/staff/session-ended?reason=${reason}`, window.location.origin).href);
  }, []);

  const ping = useCallback(async () => {
    lastPing.current = Date.now();
    try {
      const reply = await fetch("/staff/keepalive", { method: "POST", credentials: "same-origin", cache: "no-store" });
      const body = (await reply.json().catch(() => null)) as KeepAlive | null;
      if (reply.status === 503 || body?.unavailable) return; // a fault on our side is not a sign-out
      if (!reply.ok || body?.live === false) {
        endSession("none");
        return;
      }
      if (typeof body?.idleSeconds === "number") config.current.idleSeconds = body.idleSeconds;
      if (typeof body?.limitSecondsLeft === "number") config.current.limitDeadlineMs = Date.now() + body.limitSecondsLeft * 1000;
    } catch {
      // Offline: keep the local clock. The database ends the session on its own if the person never returns.
    }
  }, [endSession]);

  const markActive = useCallback(() => {
    if (warning.current || ended.current) return; // while the question is showing, only pressing its button counts
    const now = Date.now();
    if (now - lastActivity.current < 1000) return; // mouse movement fires constantly; once a second is plenty
    lastActivity.current = now;
    try {
      window.localStorage.setItem(STORAGE_KEY, String(now));
    } catch {
      // Storage may be blocked. The tab then counts only its own activity.
    }
    if (now - lastPing.current > PING_EVERY_MS) void ping();
  }, [ping]);

  useEffect(() => {
    lastActivity.current = Date.now();
    void ping();

    const events = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"] as const;
    events.forEach((e) => window.addEventListener(e, markActive, { passive: true }));

    const tick = () => {
      if (ended.current) return;
      let last = lastActivity.current;
      try {
        const shared = Number(window.localStorage.getItem(STORAGE_KEY));
        if (Number.isFinite(shared) && shared > last) last = shared;
      } catch {
        // see above
      }
      const next = idleState({ nowMs: Date.now(), lastActivityMs: last, idleSeconds: config.current.idleSeconds, limitDeadlineMs: config.current.limitDeadlineMs });
      warning.current = next.phase === "warning";
      if (next.phase === "idle_ended") endSession("idle");
      else if (next.phase === "limit_ended") endSession("limit");
      else setState((previous) => (previous.phase === next.phase && previous.secondsLeft === next.secondsLeft ? previous : next));
    };
    const timer = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      events.forEach((e) => window.removeEventListener(e, markActive));
      document.removeEventListener("visibilitychange", tick);
      window.clearInterval(timer);
    };
  }, [ping, markActive, endSession]);

  useEffect(() => {
    if (state.phase === "warning") button.current?.focus();
    if (state.phase === "recheck") codeInput.current?.focus();
  }, [state.phase]);

  async function confirmCode(event: FormEvent) {
    event.preventDefault();
    if (checking) return;
    setChecking(true);
    setCodeError(null);
    try {
      const reply = await fetch("/staff/mfa/recheck", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({ code: code.replace(/\s/g, "") }),
      });
      const body = (await reply.json().catch(() => null)) as { ok?: boolean; reason?: string } | null;
      if (body?.ok) {
        setCode("");
        const now = Date.now();
        lastActivity.current = now;
        await ping(); // learns the new time limit, so this box goes away
        setState({ phase: "active", secondsLeft: config.current.idleSeconds });
      } else if (reply.status === 401) {
        endSession("none");
      } else if (body?.reason === "session" || reply.status >= 500) {
        setCodeError("The code could not be checked just now. Try again in a moment.");
      } else {
        setCodeError("That code was not accepted. Wait for a new code in your app and try again.");
      }
    } catch {
      setCodeError("The code could not be checked just now. Check your connection and try again.");
    } finally {
      setChecking(false);
    }
  }

  function stillHere() {
    warning.current = false;
    const now = Date.now();
    lastActivity.current = now;
    try {
      window.localStorage.setItem(STORAGE_KEY, String(now));
    } catch {
      // see above
    }
    setState({ phase: "active", secondsLeft: config.current.idleSeconds });
    void ping();
  }

  if (state.phase === "recheck") {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-5">
        <div role="alertdialog" aria-modal="true" aria-labelledby="recheck-title" aria-describedby="recheck-body" className="w-full max-w-md rounded-xl border border-line bg-surface p-6 shadow-xl">
          <h2 id="recheck-title" className="text-lg font-semibold">Confirm it is you to keep working</h2>
          <p id="recheck-body" className="mt-2 text-sm">
            For security, staff sign-ins need a fresh authenticator code from time to time. Enter the current code from your app. You will stay on this page and lose nothing.
          </p>
          <form onSubmit={confirmCode} className="mt-4">
            <label htmlFor="recheck-code" className="block text-sm font-medium">Authenticator code</label>
            <input
              id="recheck-code"
              ref={codeInput}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={10}
              className="mt-1.5 w-full rounded-md border border-line bg-surface px-3 py-2.5 font-mono text-lg tracking-widest"
            />
            {codeError && <p role="alert" className="mt-2 text-sm">{codeError}</p>}
            <p className="mt-3 text-sm text-muted" aria-hidden="true">Signing out in <span className="font-mono text-base text-ink">{clock(state.secondsLeft)}</span> unless you confirm</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="submit" disabled={checking || code.replace(/\s/g, "").length < 6} className="rounded-md bg-signal px-5 py-3 text-base font-medium text-on-signal hover:opacity-90 disabled:opacity-60">
                {checking ? "Checking…" : "Confirm"}
              </button>
            </div>
          </form>
          <form action="/auth/signout" method="post" className="mt-3">
            <button type="submit" className="rounded-md border border-ink px-5 py-3 text-base font-medium">Sign out now</button>
          </form>
        </div>
      </div>
    );
  }

  if (state.phase !== "warning") return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-5">
      <div role="alertdialog" aria-modal="true" aria-labelledby="idle-title" aria-describedby="idle-body" className="w-full max-w-md rounded-xl border border-line bg-surface p-6 shadow-xl">
        <h2 id="idle-title" className="text-lg font-semibold">Are you still there?</h2>
        <p id="idle-body" className="mt-2 text-sm">
          We noticed you have been inactive. To keep the staff area safe, we will sign you out if you do not answer.
        </p>
        <p className="mt-3 text-sm text-muted" aria-hidden="true">Signing out in <span className="font-mono text-base text-ink">{clock(state.secondsLeft)}</span></p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button ref={button} type="button" onClick={stillHere} className="rounded-md bg-signal px-5 py-3 text-base font-medium text-on-signal hover:opacity-90">
            I am still here
          </button>
          <form action="/auth/signout" method="post">
            <button type="submit" className="rounded-md border border-ink px-5 py-3 text-base font-medium">Sign out now</button>
          </form>
        </div>
      </div>
    </div>
  );
}
