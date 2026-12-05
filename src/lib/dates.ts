/** Customer-facing times are shown in Nigerian time (WAT), whatever the server's clock is set to. */
export function formatLagos(iso: string, locale = "en-NG"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(date).replace(/\u202f/g, " ");
}
