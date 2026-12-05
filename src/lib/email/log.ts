import type { EmailProvider } from "./types";
import { maskAddress, validateEmailMessage } from "./validate";

/** Development only: sends nothing and logs the subject and a masked recipient. Bodies and attachments are never logged. */
export function createLogProvider(write: (line: string) => void = (line) => console.info(line)): EmailProvider {
  return {
    name: "log",
    async send(message) {
      const problem = validateEmailMessage(message);
      if (problem) return { ok: false, retryable: false, error: `invalid_message:${problem}` };
      write(`[email:log] to=${maskAddress(message.to)} subject="${message.subject}" attachments=${message.attachments?.length ?? 0}`);
      return { ok: true, providerMessageId: `log-${crypto.randomUUID()}` };
    },
  };
}
