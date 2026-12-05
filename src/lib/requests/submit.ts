/**
 * The submit flow: load the service version and prices, prepare the request, make the one database call.
 * The database and the id source are passed in, so the whole flow is tested without a network.
 */
import type { Locale } from "@/lib/i18n";
import type { SensitiveCodec } from "@/lib/crypto/sensitive";
import type { AnswerError } from "@/lib/services/answers";
import type { PriceTable, Quote } from "@/lib/services/pricing";
import { prepareServiceRequest, type Acknowledged, type CreateRequestArgs, type RequestVersion } from "./prepare";

/** Codes raised by `create_service_request`. */
export const REJECT_CODES = [
  "invalid_language", "invalid_submission_token", "invalid_currency", "invalid_summary", "invalid_answers", "invalid_sensitive_answers",
  "invalid_price_lines", "invalid_acknowledgements", "customer_not_found", "customer_email_not_verified", "submission_token_reused",
  "version_not_found", "service_not_available", "payment_method_missing", "payment_method_inactive", "price_line_mismatch",
  "nothing_to_pay", "acknowledgement_required", "too_many_answers", "answer_key_clash",
] as const;
export type RejectCode = (typeof REJECT_CODES)[number];

export class RequestRejectedError extends Error {
  constructor(readonly code: RejectCode) {
    super(`Request rejected: ${code}`);
    this.name = "RequestRejectedError";
  }
}

export type CreatedRequest = {
  ticketId: string;
  reference: string;
  paymentId: string;
  paymentReference: string;
  amountMinor: number;
  currency: string;
  expiresAt: string;
  /** False when the same submission was sent before and the first ticket was returned. */
  created: boolean;
};

export interface RequestDb {
  loadVersion(versionId: string): Promise<RequestVersion | null>;
  loadPrices(serviceId: string): Promise<PriceTable>;
  createRequest(args: CreateRequestArgs): Promise<CreatedRequest>;
}

export type SubmitInput = {
  customerId: string;
  versionId: string;
  language: Locale;
  isTest: boolean;
  /** Made once when the form opens, so pressing Submit twice cannot create two tickets. */
  submissionToken: string;
  rawAnswers: Record<string, unknown>;
  acknowledged: Acknowledged;
};

export type SubmitResult =
  | { ok: true; request: CreatedRequest; quote: Quote | null }
  | { ok: false; kind: "invalid"; errors: AnswerError[] }
  | { ok: false; kind: "rejected"; code: RejectCode };

export async function submitServiceRequest(
  deps: { db: RequestDb; codec: SensitiveCodec; newId?: () => string; now?: Date },
  input: SubmitInput,
): Promise<SubmitResult> {
  const version = await deps.db.loadVersion(input.versionId);
  if (!version) return { ok: false, kind: "rejected", code: "version_not_found" };

  const prices = await deps.db.loadPrices(version.serviceId);
  const prepared = await prepareServiceRequest({
    ticketId: (deps.newId ?? (() => crypto.randomUUID()))(),
    customerId: input.customerId,
    language: input.language,
    isTest: input.isTest,
    submissionToken: input.submissionToken,
    version,
    rawAnswers: input.rawAnswers,
    acknowledged: input.acknowledged,
    prices,
    codec: deps.codec,
    now: deps.now,
  });
  if (!prepared.ok) return { ok: false, kind: "invalid", errors: prepared.errors };

  try {
    const request = await deps.db.createRequest(prepared.args);
    // On a repeat the first ticket comes back, and the quote just computed may differ if prices moved since, so it is not offered.
    return { ok: true, request, quote: request.created ? prepared.quote : null };
  } catch (e) {
    if (e instanceof RequestRejectedError) return { ok: false, kind: "rejected", code: e.code };
    throw e;
  }
}
