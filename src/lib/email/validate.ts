import { MAX_ATTACHMENT_BYTES, type EmailMessage } from "./types";

const ADDRESS = /^[^\s@,;<>()"'\\]+@[^\s@,;<>()"'\\]+\.[^\s@,;<>()"'\\]+$/;
const TAG = /^[A-Za-z0-9_-]{1,256}$/;

/** Returns a short reason code if the message must not be sent, otherwise null. Runs before any network call. */
export function validateEmailMessage(m: EmailMessage): string | null {
  if (m.to.length > 254 || !ADDRESS.test(m.to)) return "recipient";
  if (m.subject.trim() === "" || m.subject.length > 200 || /[\r\n]/.test(m.subject)) return "subject";
  if (m.text.trim() === "") return "body";
  if (m.idempotencyKey.length < 1 || m.idempotencyKey.length > 256 || !/^[\x21-\x7e]+$/.test(m.idempotencyKey)) {
    return "idempotency_key";
  }
  let total = 0;
  for (const a of m.attachments ?? []) {
    if (a.filename === "" || a.filename.length > 200 || /[\\/\r\n]/.test(a.filename)) return "attachment_name";
    total += a.content.length;
  }
  if (total > MAX_ATTACHMENT_BYTES) return "attachments_too_large";
  return null;
}

/** Tags the provider will accept; anything else is dropped rather than risking a rejected email. */
export function safeTags(tags: Record<string, string> | undefined): { name: string; value: string }[] {
  return Object.entries(tags ?? {})
    .filter(([name, value]) => TAG.test(name) && TAG.test(value))
    .map(([name, value]) => ({ name, value }));
}

/** For logs: keeps the first letter and the domain only. */
export function maskAddress(address: string): string {
  const at = address.lastIndexOf("@");
  if (at < 1) return "***";
  return `${address[0]}***${address.slice(at)}`;
}
