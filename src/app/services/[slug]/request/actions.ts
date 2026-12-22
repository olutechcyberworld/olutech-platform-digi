"use server";

import { z } from "zod";
import { notifyBusiness } from "@/lib/email/notify-business";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { submitRequestForCustomer, type RejectCode } from "@/lib/requests";
import type { AnswerError } from "@/lib/services/answers";
import { loadService } from "@/lib/services/catalogue";

const input = z.object({
  slug: z.string().max(60),
  versionId: z.string().uuid(),
  submissionToken: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
  answers: z.record(z.string().max(60), z.unknown()).refine((a) => Object.keys(a).length <= 100 && JSON.stringify(a).length <= 100_000, "answers too large"),
  acknowledged: z.object({ scopeStatement: z.boolean(), deletionTerms: z.boolean() }),
});

export type SubmitActionResult =
  | { status: "ok"; reference: string }
  | { status: "invalid"; errors: AnswerError[] }
  | { status: "rejected"; code: RejectCode }
  | { status: "signin" };

/**
 * Called from the request form. Everything here is decided on the server: who the customer is, whether the request is a
 * test, and which service version it belongs to. The browser supplies only the answers and the two ticks.
 */
export async function submitRequestAction(raw: unknown): Promise<SubmitActionResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { status: "rejected", code: "invalid_answers" };
  const { slug, versionId, submissionToken, answers, acknowledged } = parsed.data;

  const { user, customer } = await getCurrentCustomer();
  if (!user) return { status: "signin" };
  if (!customer) return { status: "rejected", code: "customer_not_found" };

  // The version must be the one this customer is allowed to see for this service; a request for any other is refused.
  const service = await loadService(slug, { preview: customer.is_test });
  if (!service || service.version.id !== versionId) return { status: "rejected", code: "service_not_available" };

  const result = await submitRequestForCustomer({
    customerId: customer.id,
    versionId,
    language: "en",
    isTest: customer.is_test,
    submissionToken,
    rawAnswers: answers,
    acknowledged,
  });
  if (result.ok) {
    await notifyBusiness("New request", result.request.reference);
    return { status: "ok", reference: result.request.reference };
  }
  return result.kind === "invalid" ? { status: "invalid", errors: result.errors } : { status: "rejected", code: result.code };
}
