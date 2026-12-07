/** Customer-facing times are shown in Nigerian time (WAT), whatever the server's clock is set to. */
export function formatLagos(iso: string, locale = "en-NG"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(date).replace(/\u202f/g, " ");
}

/**
 * Reads a `datetime-local` field ("2026-12-05T14:30") as Nigerian time (WAT, UTC+1, no daylight saving). Returns null for
 * anything that is not a real date and time, such as "2026-02-31T10:00".
 */
export function parseLagosDateTime(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, se] = m;
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${se ?? "00"}+01:00`);
  if (Number.isNaN(date.getTime())) return null;
  // JavaScript rolls 31 February into March; a real date survives a round trip through its own parts.
  const back = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const part = (t: string) => back.find((x) => x.type === t)?.value;
  return part("year") === y && part("month") === mo && part("day") === d && part("hour") === h && part("minute") === mi ? date : null;
}

/** Today's date in Nigerian time as YYYY-MM-DD, for date fields. */
export function lagosToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** A date field (YYYY-MM-DD) that is a real calendar date, or null. */
export function parseDateField(value: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? value.trim() : null;
}

/** Whole days from one YYYY-MM-DD date to another (to minus from). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Shifts a YYYY-MM-DD date by a number of days. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** A stored time as the value of a `datetime-local` field, in Nigerian time ("2026-12-05T14:30"). */
export function toLagosInput(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}
