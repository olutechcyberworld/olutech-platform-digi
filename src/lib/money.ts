/** Amounts are whole minor units (kobo). This is the only place they become display text. */
export function formatMinor(amountMinor: number, currency: string, locale = "en-NG"): string {
  if (!Number.isSafeInteger(amountMinor)) throw new Error("Amount must be a whole number of minor units.");
  const formatted = new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(amountMinor / 100);
  return formatted.replace(/\u00a0/g, " ");
}
