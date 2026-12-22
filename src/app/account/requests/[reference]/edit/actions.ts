"use server";

import { z } from "zod";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { notifyBusiness } from "@/lib/email/notify-business";
import type { AnswerError } from "@/lib/services/answers";

const input = z.object({
  reference: z.string().regex(/^[A-Za-z0-9-]{4,24}$/),
  answers: z.record(z.string().max(60), z.unknown()).refine((a) => JSON.stringify(a).length <= 100_000),
  acknowledged: z.object({ scopeStatement: z.boolean(), deletionTerms: z.boolean() }),
});

export async function updateRequestAction(raw: unknown): Promise<{ status: "ok" } | { status: "invalid"; errors: AnswerError[] } | { status: "rejected"; message: string }> {
  const parsed = input.safeParse(raw);
  const { customer } = await getCurrentCustomer();
  if (!parsed.success || !customer) return { status: "rejected", message: "Your changes could not be saved. Please sign in and try again." };
  const { updateRequest } = await import("@/lib/requests/edit");
  const result = await updateRequest(parsed.data.reference, customer.id, parsed.data.answers, parsed.data.acknowledged);
  if (result.status === "ok") {
    await notifyBusiness("Request edited", parsed.data.reference);
    return { status: "ok" };
  }
  if (result.status === "invalid") return result;
  return {
    status: "rejected",
    message: result.status === "price" ? "That change would alter the price, so it cannot be made here." : "This request can no longer be edited.",
  };
}
