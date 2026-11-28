/** Paths that need a signed-in customer. Everything else is open to visitors (decision D8). */
const PROTECTED_PREFIXES = ["/account"];

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * Accepts only a path inside this site. Anything that could send the customer to another
 * site (absolute URLs, protocol-relative URLs, backslash tricks, control characters) falls back.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/account"): string {
  if (!next) return fallback;
  if (!next.startsWith("/")) return fallback;
  if (next.startsWith("//")) return fallback;
  if (next.includes("\\")) return fallback;
  if (/[\u0000-\u001F\u007F]/.test(next)) return fallback;
  if (/^\/[a-zA-Z][a-zA-Z0-9+.-]*:/.test(next)) return fallback;
  return next;
}
