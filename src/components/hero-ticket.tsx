"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";
import { StatusBadge } from "@/components/status-badge";
import { getMessages } from "@/lib/i18n";
import { trackStates, TRACK_STEPS } from "@/lib/requests/track";

const FINISHED_AT = [0, 1, 2, 4] as const; // steps finished in each of the four example states
const STEP_MS = 2600;
function useReducedMotion() {
  return useSyncExternalStore(
    (cb) => {
      const q = window.matchMedia("(prefers-reduced-motion: reduce)");
      q.addEventListener("change", cb);
      return () => q.removeEventListener("change", cb);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}

/**
 * The example request on the home page. It plays through its four states once, as the page opens, so a visitor sees what
 * a request does (pay, prepare, deliver, complete) before reading about it. It can be paused and replayed, and with reduced
 * motion it waits for a tap on "next".
 */
export function HeroTicket() {
  const m = getMessages();
  const t = m.home.ticket;
  const track = m.services.request.track;
  const reduced = useReducedMotion();
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const last = t.states.length - 1;
  const autoplay = playing && !reduced;

  useEffect(() => {
    if (!autoplay || step >= last) return;
    timer.current = setTimeout(() => setStep((s) => s + 1), step === 0 ? 1800 : STEP_MS);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [autoplay, step, last]);

  const state = t.states[step];
  const states = trackStates(FINISHED_AT[step]);
  const stamped = step >= 1;
  const atEnd = step >= last;

  function control() {
    if (reduced) { setStep((s) => (s >= last ? 0 : s + 1)); return; }
    if (atEnd) { setStep(0); setPlaying(true); return; }
    setPlaying((p) => !p);
  }
  const label = reduced ? (atEnd ? t.replay : t.next) : atEnd ? t.replay : playing ? t.pause : t.resume;
  const icon = reduced ? (atEnd ? "replay" : "plus") : atEnd ? "replay" : playing ? "pause" : "play";

  return (
    <div className="ticket-live lift relative">
      <span className="stamp" data-on={stamped} aria-hidden>{t.stamp}</span>
      <div className="px-6 pt-6 pb-6">
        <p className="text-sm text-muted">{t.caption}</p>
        <p className="mt-1 font-mono text-3xl font-semibold tracking-wider">{t.reference}</p>
        <div className="mt-3 min-h-7" aria-live="polite">
          <StatusBadge key={step} tone={state.tone as "wait" | "ok"}>{state.status}</StatusBadge>
        </div>
        <p className="mt-3 text-sm text-muted">{t.note}</p>
      </div>
      <div className="ticket-perf" aria-hidden />
      <div className="px-6 pt-7 pb-5">
        <ol className="track">
          {TRACK_STEPS.map((key, i) => (
            <li key={key} data-state={states[i]} aria-current={states[i] === "current" ? "step" : undefined}>
              <span className="track-node" aria-hidden>
                {states[i] === "done" && <Icon name="check" size={13} strokeWidth={3} />}
                {states[i] === "current" && <span className="block size-2 rounded-full bg-on-sun" />}
              </span>
              <p className={states[i] === "todo" ? "font-medium text-muted" : "font-semibold"}>
                {track[key]}
                <span className="sr-only"> ({states[i] === "done" ? track.done : states[i] === "current" ? track.current : track.todo})</span>
              </p>
              {states[i] === "current" && <p className="mt-0.5 text-sm text-muted">{state.detail}</p>}
            </li>
          ))}
        </ol>
        <button type="button" onClick={control} className="btn btn-secondary btn-sm press mt-5 w-full">
          <Icon name={icon} size={16} />
          {label}
        </button>
      </div>
    </div>
  );
}
