/**
 * The email provider interface (amendment A10). Nothing else in the platform talks to Resend, Gmail or any other service:
 * switching provider means writing one more adapter. One message goes to one recipient, because providers count every
 * recipient against the daily allowance and because each customer's files must never be copied to another address.
 */
export type EmailAttachment = { filename: string; content: Uint8Array };

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailAttachment[];
  /** Reuse the same key when retrying the same email, so a retry can never send it twice. 1 to 256 characters. */
  idempotencyKey: string;
  /** Optional labels for the provider's logs. Letters, digits, _ and - only. Never put personal data here. */
  tags?: Record<string, string>;
};

export type EmailResult =
  | { ok: true; providerMessageId: string }
  /** `error` is a short code with no personal data, safe to store in the delivery log. */
  | { ok: false; retryable: boolean; error: string };

export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<EmailResult>;
}

/**
 * Largest total attachment size accepted, before encoding. Resend allows 40 MB after Base64 encoding (about 30 MB of
 * files) and a Gmail Business mailbox 25 MB, so one conservative figure serves both.
 */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
