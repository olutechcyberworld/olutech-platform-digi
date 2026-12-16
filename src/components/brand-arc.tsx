/**
 * A large open ring with a node dot, after the ring and the dots of the Olutech mark. It is a graphic, not the logo: it takes
 * its colour from the text colour around it, and sits behind content as a quiet shape.
 */
export function BrandArc({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 400 400" fill="none" aria-hidden focusable="false" className={className}>
      <circle cx="200" cy="200" r="150" stroke="currentColor" strokeWidth="58" strokeDasharray="720 230" transform="rotate(118 200 200)" />
      <circle cx="74" cy="252" r="34" fill="currentColor" />
    </svg>
  );
}
