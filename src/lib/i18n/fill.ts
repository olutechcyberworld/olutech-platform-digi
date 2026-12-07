/** Puts values into a message such as "Sent to {email}". A placeholder with no value is left as it is, so a gap is visible in testing. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{([a-z][a-zA-Z]*)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));
}
