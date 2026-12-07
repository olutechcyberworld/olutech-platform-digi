/** Shows enough of an address to recognise it without writing it out in full: ada.obi@example.com becomes a***@example.com. */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  return `${email[0]}***${email.slice(at)}`;
}
