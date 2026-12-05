import type { PriceTable, PricingRules } from "./pricing";
import { resolveText, type TranslationSet } from "./translations";
import type { Locale } from "@/lib/i18n";

export type PriceListItem = { key: string; label: string; amountMinor: number; kind: "base" | "extra" | "each" };

/** The prices a visitor sees on a service page: the base price, then each optional or conditional extra. */
export function buildPriceList(rules: PricingRules, prices: PriceTable, translations: TranslationSet, language: Locale): PriceListItem[] {
  const items: PriceListItem[] = [];
  for (const line of rules.lines) {
    const price = prices[line.priceKey];
    if (!price) continue;
    items.push({
      key: line.key,
      label: resolveText(translations, language, "labels", `price.${line.key}`)?.text ?? line.key,
      amountMinor: price.offerMinor,
      kind: line.type === "base" ? "base" : line.type === "per_unit" ? "each" : "extra",
    });
  }
  return items;
}
