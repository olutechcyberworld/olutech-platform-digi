import { getMessages, type Locale } from "@/lib/i18n";
import type { AnswerErrorCode } from "@/lib/services/answers";

/** Text for a field error code. Falls back to a generic line so an unexpected code never shows as blank. */
export function answerErrorMessage(code: AnswerErrorCode, locale: Locale = "en"): string {
  const m = getMessages(locale).services;
  return m.errors[code] ?? m.form.checkAnswers;
}

/** Text for a database rejection code. Codes without a dedicated line get the generic "could not save" message. */
export function rejectionMessage(code: string, locale: Locale = "en"): string {
  const m = getMessages(locale).services;
  return (m.rejections as Record<string, string>)[code] ?? m.form.saveFailed;
}
