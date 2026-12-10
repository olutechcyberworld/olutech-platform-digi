import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

/**
 * A staff session is a row the database checks (migration 20261208000100). It starts only when the server has seen a
 * correct authenticator code, is extended by activity, and ends after too long idle or too long in total. These helpers
 * are the server's side of that. The limits themselves are the database's, never decided here.
 */
export type SessionReason = "live" | "idle" | "limit" | "none" | "proof";
export type SessionStatus = { live: boolean; idleSeconds: number; limitSecondsLeft: number; reason: SessionReason };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The session id inside a sign-in token, or null. The token was just returned by Supabase, so it is read, not verified. */
export function sessionIdFromAccessToken(token: unknown): string | null {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")) as { session_id?: unknown };
    return typeof payload.session_id === "string" && UUID.test(payload.session_id) ? payload.session_id : null;
  } catch {
    return null;
  }
}

const touchRow = z.object({
  out_live: z.boolean(),
  out_idle_seconds: z.number().int(),
  out_limit_seconds_left: z.number().int(),
  out_reason: z.enum(["live", "idle", "limit", "none", "proof"]),
});

/** Extends a live session and reports where it stands. An expired session is reported, never revived. */
export async function touchStaffSession(client: SupabaseClient): Promise<SessionStatus> {
  const { data, error } = await client.rpc("touch_staff_session");
  if (error) {
    console.error("touch_staff_session failed", { code: error.code });
    throw new Error("The staff session could not be checked.");
  }
  const row = touchRow.parse(Array.isArray(data) ? data[0] : data);
  return { live: row.out_live, idleSeconds: row.out_idle_seconds, limitSecondsLeft: row.out_limit_seconds_left, reason: row.out_reason };
}

/** Server layer only (service role). Call it right after a correct authenticator code was seen for this session. */
export async function startStaffSession(admin: SupabaseClient, authUserId: string, sessionId: string): Promise<void> {
  const { error } = await admin.rpc("start_staff_session", { p_auth_user_id: authUserId, p_session_id: sessionId });
  if (error) {
    console.error("start_staff_session failed", { code: error.code });
    throw new Error("The staff session could not be started.");
  }
}

/** Deletes the session row so a copied token stops working for staff at once. It never throws: signing out must still happen. */
export async function endStaffSession(client: SupabaseClient): Promise<void> {
  try {
    const { error } = await client.rpc("end_staff_session");
    if (error) console.error("end_staff_session failed", { code: error.code });
  } catch {
    console.error("end_staff_session failed", { kind: "exception" });
  }
}

export type EndedReason = "idle" | "limit" | "none" | "manual";

/** Reasons arrive in a URL, so anything unexpected is treated as "none". */
export function endedReason(value: string | null | undefined): EndedReason {
  return value === "idle" || value === "limit" || value === "manual" ? value : "none";
}

export function sessionEndedPath(reason: string | null | undefined): string {
  return `/staff/session-ended?reason=${endedReason(reason)}`;
}
