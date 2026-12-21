/** A small drawing for the cafe, in the colours of the page around it: papers and a tick for a finished request. */
export function CafeArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 180 130" fill="none" aria-hidden focusable="false" className={className}>
      <rect x="22" y="34" width="104" height="80" rx="10" fill="currentColor" opacity=".14" />
      <rect x="38" y="20" width="104" height="80" rx="10" fill="var(--surface)" stroke="currentColor" strokeWidth="3" />
      <path d="M54 44h48M54 58h72M54 72h40" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      <circle cx="136" cy="96" r="22" fill="var(--sun)" stroke="var(--ink)" strokeWidth="3" />
      <path d="M126 96l7 7 12-14" stroke="var(--on-sun)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
