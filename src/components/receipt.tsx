import type { ReactNode } from "react";

/**
 * A request as a counter receipt: the reference, what is being paid for, the total. Used beside a request and, live, beside the
 * form while it is being filled in. The notches repeat the queue ticket on the home page.
 */
export function Receipt({ heading, reference, lines, total, totalLabel, note, footer, className = "", compact = false }: {
  heading: string;
  reference?: string;
  lines: { key: string; text: string; amount: string }[];
  total?: string;
  totalLabel: string;
  note?: string;
  footer?: ReactNode;
  className?: string;
  /** Tighter spacing, for a side column that must fit on one screen. */
  compact?: boolean;
}) {
  return (
    <section aria-label={heading} className={`ticket lift ${className}`}>
      <div className={compact ? "px-4 pt-3 pb-2" : "px-6 pt-6 pb-5"}>
        <h2 className="text-sm font-medium text-muted">{heading}</h2>
        {reference && <p className="mt-1 break-all font-mono text-2xl font-semibold tracking-wider">{reference}</p>}
      </div>
      <div className="ticket-perf" aria-hidden />
      <div className={compact ? "px-4 pt-3 pb-3" : "px-6 pt-5 pb-6"}>
        {lines.length > 0 ? (
          <ul className={`grid text-sm ${compact ? "gap-1" : "gap-2"}`}>
            {lines.map((l) => (
              <li key={l.key} className="flex justify-between gap-4"><span>{l.text}</span><span className="font-mono tabular-nums">{l.amount}</span></li>
            ))}
          </ul>
        ) : null}
        {total && (
          <p className={`flex items-baseline justify-between gap-4 ${lines.length > 0 ? compact ? "mt-2 border-t-2 border-dashed border-line pt-2" : "mt-4 border-t-2 border-dashed border-line pt-4" : ""}`}>
            <span className="font-semibold">{totalLabel}</span>
            <span key={total} className="rise font-mono text-2xl font-semibold tabular-nums">{total}</span>
          </p>
        )}
        {note && <p className={compact ? "sr-only" : "mt-2 text-xs text-muted"}>{note}</p>}
        {footer}
      </div>
    </section>
  );
}
