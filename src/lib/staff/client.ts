import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { proofHeaders, readProofKey } from "./proof";
import { sessionIdFromAccessToken } from "./session";

/**
 * What to send with a staff request so the database accepts it, worked out from the sign-in cookies. A client built with
 * these headers carries the proof on every call. `keyMissing` lets the caller say so plainly when STAFF_PROOF_KEY is not set.
 */
export async function staffProofFor(base: SupabaseClient, nowMs: number = Date.now()): Promise<{ headers: Record<string, string>; keyMissing: boolean }> {
  const key = readProofKey(process.env.STAFF_PROOF_KEY);
  if (!key) return { headers: {}, keyMissing: true };
  const { data } = await base.auth.getSession();
  return { headers: proofHeaders(key, sessionIdFromAccessToken(data.session?.access_token), nowMs), keyMissing: false };
}

/** Explains, in the server log only, why a live-looking session was refused for want of a proof. */
export function logProofRefused(keyMissing: boolean): void {
  console.error(
    keyMissing
      ? "A staff request was refused: STAFF_PROOF_KEY is not set. Set it in .env.local (and as a hosting secret), then restart."
      : "A staff request was refused: its proof was not accepted. Check that STAFF_PROOF_KEY is exactly the value stored in the database (server_secrets, name staff_proof_key).",
  );
}
