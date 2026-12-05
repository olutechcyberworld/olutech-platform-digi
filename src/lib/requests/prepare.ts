/**
 * Turns a customer's submitted answers into the arguments of `create_service_request`.
 * Order matters: validate, price, then encrypt each sensitive answer bound to the new ticket id, so a rejected form
 * never costs an encryption and a ciphertext can never be replayed on another ticket.
 * Nothing here talks to the database or the network.
 */
import type { Locale } from "@/lib/i18n";
import { bytesToHex } from "@/lib/crypto/bytes";
import type { JsonValue, SensitiveCodec } from "@/lib/crypto/sensitive";
import { splitSensitive, validateAnswers, type AnswerError } from "@/lib/services/answers";
import { parseFormSchema } from "@/lib/services/form-schema";
import { calculateQuote, parsePricingRules, pricingProblems, type PriceTable, type Quote } from "@/lib/services/pricing";
import { resolveText, type TranslationSet } from "@/lib/services/translations";

export type RequestVersion = {
  id: string;
  versionNumber: number;
  serviceId: string;
  serviceSlug: string;
  formSchema: unknown;
  pricingRules: unknown;
  translations: TranslationSet;
};

/** The customer's own action at the payment step: both boxes ticked (specification Section 11). */
export type Acknowledged = { scopeStatement: boolean; deletionTerms: boolean };

export type PrepareInput = {
  ticketId: string;
  customerId: string;
  language: Locale;
  isTest: boolean;
  submissionToken: string;
  version: RequestVersion;
  rawAnswers: Record<string, unknown>;
  acknowledged: Acknowledged;
  prices: PriceTable;
  codec: SensitiveCodec;
  now?: Date;
};

/** Parameter names match the database function exactly. */
export type CreateRequestArgs = {
  p_ticket_id: string;
  p_customer_id: string;
  p_service_version_id: string;
  p_language: Locale;
  p_is_test: boolean;
  p_submission_token: string;
  p_summary: string | null;
  p_currency: string;
  p_plain_answers: Record<string, JsonValue>;
  p_sensitive_answers: Record<string, { hex: string; key_id: string }>;
  p_price_lines: {
    line_type: string;
    description: string;
    price_key: string;
    quantity: number;
    unit_amount_minor: number;
    list_unit_amount_minor: number;
    amount_minor: number;
  }[];
  p_acknowledgements: { kind: "deletion_terms" | "scope_statement"; text_version: string; language: Locale }[];
};

export type Prepared = { ok: true; args: CreateRequestArgs; quote: Quote } | { ok: false; errors: AnswerError[] };

/** Records which wording was shown: a published version's text is frozen, so service, version, language and kind identify it. */
export function acknowledgementVersion(slug: string, versionNumber: number, language: Locale, kind: "deletion_terms" | "scope_statement"): string {
  return `${slug}/v${versionNumber}/${language}/${kind}`;
}

export async function prepareServiceRequest(input: PrepareInput): Promise<Prepared> {
  const { version, language, codec } = input;

  // A definition that does not hold together is our fault, not the customer's, so it throws rather than returning errors.
  const form = parseFormSchema(version.formSchema);
  const rules = parsePricingRules(version.pricingRules);
  const problems = pricingProblems(rules, form);
  if (problems.length > 0) throw new Error(`Service ${version.serviceSlug} has inconsistent pricing: ${problems.join("; ")}`);

  const checked = validateAnswers(form, input.rawAnswers, input.now);
  const errors: AnswerError[] = checked.ok ? [] : [...checked.errors];
  if (!input.acknowledged.scopeStatement) errors.push({ field: "ack_scope_statement", code: "required" });
  if (!input.acknowledged.deletionTerms) errors.push({ field: "ack_deletion_terms", code: "required" });
  if (!checked.ok || errors.length > 0) return { ok: false, errors };

  const quote = calculateQuote(rules, checked.answers, input.prices);

  const { plain, sensitive } = splitSensitive(form, checked.answers);
  const sensitiveSealed: CreateRequestArgs["p_sensitive_answers"] = {};
  for (const [fieldKey, value] of Object.entries(sensitive)) {
    const sealed = await codec.encrypt({ ticketId: input.ticketId, fieldKey, value: value as JsonValue });
    sensitiveSealed[fieldKey] = { hex: bytesToHex(sealed.ciphertext), key_id: sealed.keyId };
  }

  const text = (kind: "labels" | "messages", key: string) => resolveText(version.translations, language, kind, key);
  const name = text("labels", "service.name");
  const notice = text("messages", "notice.summary");
  const scope = version.translations[language]?.scopeStatement ? { language } : version.translations.en?.scopeStatement ? { language: "en" as Locale } : undefined;
  if (!notice) throw new Error(`Service ${version.serviceSlug} has no deletion notice (message notice.summary).`);
  if (!scope) throw new Error(`Service ${version.serviceSlug} has no scope statement.`);

  const args: CreateRequestArgs = {
    p_ticket_id: input.ticketId,
    p_customer_id: input.customerId,
    p_service_version_id: version.id,
    p_language: language,
    p_is_test: input.isTest,
    p_submission_token: input.submissionToken,
    p_summary: name ? name.text.slice(0, 200) : null,
    p_currency: quote.currency,
    p_plain_answers: plain as Record<string, JsonValue>,
    p_sensitive_answers: sensitiveSealed,
    p_price_lines: quote.lines.map((l) => ({
      line_type: l.lineType,
      description: (text("labels", l.descriptionKey)?.text ?? l.key).slice(0, 200),
      price_key: l.priceKey,
      quantity: l.quantity,
      unit_amount_minor: l.unitAmountMinor,
      list_unit_amount_minor: l.listUnitAmountMinor,
      amount_minor: l.amountMinor,
    })),
    p_acknowledgements: [
      { kind: "deletion_terms", text_version: acknowledgementVersion(version.serviceSlug, version.versionNumber, notice.language, "deletion_terms"), language: notice.language },
      { kind: "scope_statement", text_version: acknowledgementVersion(version.serviceSlug, version.versionNumber, scope.language, "scope_statement"), language: scope.language },
    ],
  };
  return { ok: true, args, quote };
}
