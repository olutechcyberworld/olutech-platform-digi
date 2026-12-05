import "server-only";
import { parseEmailConfig } from "./config-schema";
import { createLogProvider } from "./log";
import { createResendProvider } from "./resend";
import type { EmailProvider } from "./types";

let cached: EmailProvider | undefined;

/** Server code only. Reads the email settings the first time it is needed. */
export function getEmailProvider(): EmailProvider {
  if (cached) return cached;
  const config = parseEmailConfig(
    {
      EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
      EMAIL_FROM: process.env.EMAIL_FROM,
      RESEND_API_KEY: process.env.RESEND_API_KEY,
    },
    process.env.NODE_ENV,
  );
  cached =
    config.EMAIL_PROVIDER === "resend"
      ? createResendProvider({ apiKey: config.RESEND_API_KEY as string, from: config.EMAIL_FROM })
      : createLogProvider();
  return cached;
}
