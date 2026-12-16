import { Icon } from "@/components/icons";
import { getMessages } from "@/lib/i18n";
import type { TrackState } from "@/lib/requests/track";

export type RailStep = { key: string; label: string; state: TrackState; detail?: string };

/** The four steps of a request. Across the page from tablet size up, down the page on a phone. */
export function ProgressRail({ steps, label }: { steps: RailStep[]; label: string }) {
  const t = getMessages().services.request.track;
  const words = { done: t.done, current: t.current, todo: t.todo } as const;
  return (
    <ol className="rail" aria-label={label}>
      {steps.map((s) => (
        <li key={s.key} data-state={s.state} aria-current={s.state === "current" ? "step" : undefined}>
          <span className="rail-node" aria-hidden>
            {s.state === "done" && <Icon name="check" size={13} strokeWidth={3} />}
            {s.state === "current" && <span className="block size-2 rounded-full bg-on-sun" />}
          </span>
          <p className={s.state === "todo" ? "font-medium text-muted" : "font-semibold"}>
            {s.label}
            <span className="sr-only"> ({words[s.state]})</span>
          </p>
          {s.detail && <p className="mt-0.5 max-w-[26ch] text-sm text-muted">{s.detail}</p>}
        </li>
      ))}
    </ol>
  );
}

/** Four small bars for a list row: how far a request has come, at a glance. */
export function MiniProgress({ finished, summary }: { finished: number; summary: string }) {
  return (
    <span className="inline-flex items-center gap-1" role="img" aria-label={summary}>
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className={`h-1.5 w-6 rounded-full ${i < finished ? "bg-signal" : i === finished ? "bg-sun" : "bg-line"}`} />
      ))}
    </span>
  );
}
