import type { ReactNode } from "react";
import { statusTone, type StatusTone } from "@/lib/status";

/** A status as a word with a mark. The word carries the meaning; the mark's shape repeats it, so colour is never the only signal. */
export function StatusBadge({ status, tone, children }: { status?: string; tone?: StatusTone; children: ReactNode }) {
  return (
    <span className="badge" data-tone={tone ?? (status ? statusTone(status) : "neutral")}>
      {children}
    </span>
  );
}
