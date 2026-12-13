import { randomUUID } from "node:crypto";
import type { EmailProvider } from "@/lib/email/types";
import { composeStaffEmail, composeTestEmail, type WelcomeInput, type WelcomeKind } from "./welcome-email";

/** What the screen is told about an email. `error` is a short provider code, never a message. */
export type MailOutcome = { status: "sent" } | { status: "failed"; error: string };

/** Sends the welcome email (or the access-changed email) to the person, and nobody else. One recipient per message. */
export async function sendStaffEmail(provider: () => EmailProvider, kind: WelcomeKind, input: WelcomeInput): Promise<MailOutcome> {
  let p: EmailProvider;
  try {
    p = provider();
  } catch {
    return { status: "failed", error: "email_not_configured" };
  }
  const message = composeStaffEmail(kind, input);
  try {
    // A fresh key each time: an admin who presses Resend means it, and must not be silenced by an earlier send.
    const result = await p.send({ to: input.email, subject: message.subject, text: message.text, html: message.html, idempotencyKey: `staff-${kind}-${randomUUID()}`, tags: { kind: "staff" } });
    return result.ok ? { status: "sent" } : { status: "failed", error: result.error };
  } catch {
    return { status: "failed", error: "send_exception" };
  }
}

/** The test email goes to the admin's own address only. There is no way to choose another recipient. */
export async function sendTestEmail(provider: () => EmailProvider, to: string, siteUrl: string): Promise<MailOutcome & { provider?: string }> {
  let p: EmailProvider;
  try {
    p = provider();
  } catch {
    return { status: "failed", error: "email_not_configured" };
  }
  const message = composeTestEmail({ siteUrl });
  try {
    const result = await p.send({ to, subject: message.subject, text: message.text, html: message.html, idempotencyKey: `staff-test-${randomUUID()}`, tags: { kind: "test" } });
    return result.ok ? { status: "sent", provider: p.name } : { status: "failed", error: result.error, provider: p.name };
  } catch {
    return { status: "failed", error: "send_exception", provider: p.name };
  }
}
