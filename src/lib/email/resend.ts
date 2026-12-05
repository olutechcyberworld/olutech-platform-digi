import { bytesToBase64 } from "../crypto/bytes";
import type { EmailMessage, EmailProvider, EmailResult } from "./types";
import { safeTags, validateEmailMessage } from "./validate";

const ENDPOINT = "https://api.resend.com/emails";

export type ResendOptions = {
  apiKey: string;
  /** Must use a domain verified in Resend, or Resend refuses to send to anyone but the account owner. */
  from: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/**
 * Whether trying again later can help, from Resend's documented error list (checked 30 November 2026): quota and rate
 * limits (429), server errors (5xx) and in-flight or locked requests (409, except a changed payload) clear with time.
 * Everything else (bad fields, bad key, unverified domain) needs a person to fix it.
 */
function isRetryable(status: number, code: string): boolean {
  if (status === 429 || status >= 500) return true;
  return status === 409 && code !== "invalid_idempotent_request";
}

export function createResendProvider({ apiKey, from, fetchImpl = fetch, timeoutMs = 10_000 }: ResendOptions): EmailProvider {
  return {
    name: "resend",
    async send(message: EmailMessage): Promise<EmailResult> {
      const problem = validateEmailMessage(message);
      if (problem) return { ok: false, retryable: false, error: `invalid_message:${problem}` };

      const tags = safeTags(message.tags);
      const body = {
        from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
        ...(message.attachments?.length
          ? { attachments: message.attachments.map((a) => ({ filename: a.filename, content: bytesToBase64(a.content) })) }
          : {}),
        ...(tags.length ? { tags } : {}),
      };

      let response: Response;
      try {
        response = await fetchImpl(ENDPOINT, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": message.idempotencyKey,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        return { ok: false, retryable: true, error: "resend:network_error" };
      }

      let parsed: unknown = null;
      try {
        parsed = await response.json();
      } catch {
        parsed = null;
      }
      const record = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};

      if (response.ok) {
        const id = record.id;
        // A success with no id is odd; retrying with the same idempotency key is safe, so allow it.
        if (typeof id !== "string" || id === "") return { ok: false, retryable: true, error: "resend:missing_id" };
        return { ok: true, providerMessageId: id };
      }

      // Only the status and Resend's error name are kept. The message text can echo addresses, so it is dropped.
      const name = typeof record.name === "string" && /^[a-z_]{1,60}$/.test(record.name) ? record.name : "unknown";
      return { ok: false, retryable: isRetryable(response.status, name), error: `resend:${response.status}:${name}` };
    },
  };
}
