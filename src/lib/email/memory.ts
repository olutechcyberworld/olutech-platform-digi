import type { EmailMessage, EmailProvider } from "./types";
import { validateEmailMessage } from "./validate";

/** For tests: keeps every message in memory so a test can read what would have been sent. */
export function createMemoryProvider(): EmailProvider & { readonly sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    name: "memory",
    sent,
    async send(message) {
      const problem = validateEmailMessage(message);
      if (problem) return { ok: false, retryable: false, error: `invalid_message:${problem}` };
      sent.push(message);
      return { ok: true, providerMessageId: `memory-${sent.length}` };
    },
  };
}
