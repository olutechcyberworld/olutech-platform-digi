import { createHmac } from "node:crypto";

/**
 * The proof that a staff request came through our own server. It is an HMAC-SHA256 of "<session id>:<bucket>", where the
 * bucket is the current five-minute period, under the staff proof key. The key is kept as a hosting secret
 * (STAFF_PROOF_KEY) and in the database table server_secrets, and nowhere the browser can see. The database accepts the
 * current and the previous bucket. A sign-in token copied from a browser cannot make this proof, so it cannot call the
 * staff functions directly at the database. The same calculation is made in SQL (migration 20261208000100).
 */
export const PROOF_BUCKET_SECONDS = 300;
export const PROOF_HEADER = "x-staff-proof";
const MIN_KEY_LENGTH = 32;

export function proofBucket(nowMs: number): number {
  return Math.floor(nowMs / 1000 / PROOF_BUCKET_SECONDS);
}

export function staffProof(key: string, sessionId: string, nowMs: number): string {
  return createHmac("sha256", key).update(`${sessionId}:${proofBucket(nowMs)}`).digest("hex");
}

/** A blank setting counts as not set. A key that is set but too short is a mistake worth stopping for. */
export function readProofKey(value: string | undefined): string | null {
  const key = (value ?? "").trim();
  if (key === "") return null;
  if (key.length < MIN_KEY_LENGTH) throw new Error(`STAFF_PROOF_KEY must be at least ${MIN_KEY_LENGTH} characters. Generate one with: node scripts/generate-staff-proof-key.mjs`);
  return key;
}

/** The headers to send with a staff request, or none when there is no key or no session to make a proof for. */
export function proofHeaders(key: string | null, sessionId: string | null, nowMs: number): Record<string, string> {
  return key && sessionId ? { [PROOF_HEADER]: staffProof(key, sessionId, nowMs) } : {};
}
