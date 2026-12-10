/**
 * The timing rules of the "are you still there?" popup, kept apart from the screen so they can be tested.
 * The database enforces the real limit. This only warns the person first and signs them out a little ahead of it,
 * so the screen and the database agree and the person is never surprised by a failed save.
 */
export type IdleInput = {
  nowMs: number;
  lastActivityMs: number;
  /** The idle limit the database reported. */
  idleSeconds: number;
  /** When the total time limit ends, from the database's own clock. */
  limitDeadlineMs: number;
};
export type IdleState = { phase: "active" | "warning" | "recheck" | "idle_ended" | "limit_ended"; secondsLeft: number };

/** This long before the total time limit ends, the person is asked for an authenticator code, in place. */
export const RECHECK_SECONDS = 300;

/** The popup's screen reports activity to the server at most this often. */
export const PING_EVERY_MS = 15_000;
/** Sign out this many seconds before the database would, because activity pings are sent at most this often. */
export const SAFETY_SECONDS = 30;
/** The longest warning shown before the sign-out. */
export const MAX_WARNING_SECONDS = 120;

export function idleTimings(idleSeconds: number): { signOutAfter: number; warnAfter: number } {
  const margin = Math.min(SAFETY_SECONDS, Math.floor(idleSeconds / 4));
  const signOutAfter = Math.max(10, idleSeconds - margin);
  const warning = Math.min(MAX_WARNING_SECONDS, Math.floor(signOutAfter / 3));
  return { signOutAfter, warnAfter: signOutAfter - warning };
}

export function idleState(input: IdleInput): IdleState {
  if (input.nowMs >= input.limitDeadlineMs) return { phase: "limit_ended", secondsLeft: 0 };
  const idleFor = Math.max(0, (input.nowMs - input.lastActivityMs) / 1000);
  const { signOutAfter, warnAfter } = idleTimings(input.idleSeconds);
  if (idleFor >= signOutAfter) return { phase: "idle_ended", secondsLeft: 0 };
  // Near the end of the total time limit the person confirms with a code, without losing their place. Entering the code
  // also answers the idle question, so this comes before the plain warning.
  const untilLimit = (input.limitDeadlineMs - input.nowMs) / 1000;
  if (untilLimit <= RECHECK_SECONDS) return { phase: "recheck", secondsLeft: Math.ceil(untilLimit) };
  if (idleFor >= warnAfter) return { phase: "warning", secondsLeft: Math.ceil(signOutAfter - idleFor) };
  return { phase: "active", secondsLeft: Math.ceil(signOutAfter - idleFor) };
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
