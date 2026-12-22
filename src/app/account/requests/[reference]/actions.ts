"use server";

import { notifyBusiness } from "@/lib/email/notify-business";
import { revalidatePath } from "next/cache";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { parseClaimForm, type ClaimFieldErrors } from "@/lib/payments/claim";
import { ClaimRejectedError, claimPayment, type ClaimRejectCode } from "@/lib/payments/claim-db";
import { createAdminClient } from "@/lib/supabase/admin";

export type ClaimState =
  | { status: "idle" }
  | { status: "ok" }
  | { status: "invalid"; errors: ClaimFieldErrors }
  | { status: "rejected"; code: ClaimRejectCode | "unexpected" }
  | { status: "signin" };

/**
 * "I have paid". The customer, and which payment is theirs, are decided here from the verified sign-in and from
 * row-level security; the browser supplies only the request reference and what the customer says they paid.
 */
export async function claimPaymentAction(_previous: ClaimState, formData: FormData): Promise<ClaimState> {
  const reference = formData.get("reference");
  if (typeof reference !== "string" || !/^[A-Za-z0-9-]{4,24}$/.test(reference)) return { status: "rejected", code: "payment_not_found" };

  const parsed = parseClaimForm({ senderName: formData.get("senderName"), amount: formData.get("amount"), transferredAt: formData.get("transferredAt") });
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };

  const { supabase, user, customer } = await getCurrentCustomer();
  if (!user) return { status: "signin" };
  if (!customer) return { status: "rejected", code: "customer_not_found" };

  // Row-level security returns only this customer's own ticket, so a guessed reference finds nothing.
  const { data: ticket } = await supabase.from("tickets").select("payments(reference)").eq("reference", reference).maybeSingle();
  const paymentReference = (ticket?.payments as { reference: string }[] | null)?.[0]?.reference;
  if (!paymentReference) return { status: "rejected", code: "payment_not_found" };

  try {
    await claimPayment(createAdminClient(), { customerId: customer.id, paymentReference, claim: parsed.value });
  } catch (error) {
    if (error instanceof ClaimRejectedError) return { status: "rejected", code: error.code };
    return { status: "rejected", code: "unexpected" };
  }
  revalidatePath(`/account/requests/${reference}`);
  await notifyBusiness("Payment reported", reference);
  return { status: "ok" };
}
