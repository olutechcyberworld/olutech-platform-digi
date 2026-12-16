/** Two small drawings for the doors, in the colours of the page around them: papers for the cyber cafe, linked nodes for research. */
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

export function ResearchArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 180 130" fill="none" aria-hidden focusable="false" className={className}>
      <path d="M32 98 72 40 120 78 154 26M72 40l-4 -22M120 78l30 28" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="32" cy="98" r="14" fill="currentColor" />
      <circle cx="72" cy="40" r="14" fill="var(--surface)" stroke="currentColor" strokeWidth="3.5" />
      <circle cx="120" cy="78" r="14" fill="currentColor" />
      <circle cx="154" cy="26" r="14" fill="var(--sun)" stroke="var(--ink)" strokeWidth="3" />
      <circle cx="68" cy="18" r="6" fill="currentColor" />
      <circle cx="150" cy="106" r="6" fill="currentColor" />
    </svg>
  );
}
