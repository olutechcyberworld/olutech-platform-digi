/** Amounts are whole minor units (kobo). This is the only place they become display text. */
export function formatMinor(amountMinor: number, currency: string, locale = "en-NG"): string {
  if (!Number.isSafeInteger(amountMinor)) throw new Error("Amount must be a whole number of minor units.");
  const formatted = new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(amountMinor / 100);
  return formatted.replace(/\u00a0/g, " ");
}

/**
 * Turns text typed by a person ("5,000", "₦5000.50", "NGN 5 000") into whole kobo. Returns null unless it is a clear,
 * positive naira amount with at most two decimals and at most ten digits before the point. No floating point is used.
 */
export function parseNairaToMinor(input: string): number | null {
  const cleaned = input.trim().replace(/^(₦|NGN)\s*/i, "").replace(/[,\s]/g, "");
  const m = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!m) return null;
  const kobo = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0") || "0");
  return kobo > 0 ? kobo : null;
}

/** Kobo as plain naira text for a form field, without symbol or grouping: 500000 becomes "5000", 550050 becomes "5500.50". */
export function minorToNairaInput(amountMinor: number): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new Error("Amount must be a whole number of minor units.");
  const whole = Math.floor(amountMinor / 100);
  const kobo = amountMinor % 100;
  return kobo === 0 ? String(whole) : `${whole}.${String(kobo).padStart(2, "0")}`;
}
