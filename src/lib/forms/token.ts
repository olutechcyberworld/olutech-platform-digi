/** A random submission token. `crypto.randomUUID` exists only on https and localhost; `getRandomValues` works everywhere. */
export function newToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}
