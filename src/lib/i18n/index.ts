import { en, type Messages } from "./en";

export type Locale = "en" | "yo" | "ha" | "pcm";
export const DEFAULT_LOCALE: Locale = "en";

// Only English exists in phase 1. Missing languages fall back to English, as the specification requires.
const catalogues: Partial<Record<Locale, Messages>> = { en };

export function getMessages(locale: Locale = DEFAULT_LOCALE): Messages {
  return catalogues[locale] ?? en;
}
