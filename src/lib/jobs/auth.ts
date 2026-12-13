/**
 * Checks the secret on a job request without revealing, through timing, how much of a guess was right. Both values are
 * hashed first, so the comparison always runs over two values of the same length.
 */
export async function secretMatches(provided: string | null, expected: string): Promise<boolean> {
  if (!provided || !expected) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(provided)), crypto.subtle.digest("SHA-256", enc.encode(expected))]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** `Authorization: Bearer <secret>` and nothing else. */
export function bearerToken(header: string | null): string | null {
  if (!header) return null;
  const m = /^Bearer ([^\s]+)$/.exec(header.trim());
  return m ? m[1] : null;
}
