"use server";

import { notifyBusiness } from "@/lib/email/notify-business";
import { revalidatePath } from "next/cache";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { getSensitiveCodec } from "@/lib/crypto/config";
import { parseRefundForm, type RefundFieldErrors } from "@/lib/payments/refund";
import { RefundRejectedError, requestRefund, withdrawRefund, type RefundRejectCode } from "@/lib/payments/refund-db";
import { createAdminClient } from "@/lib/supabase/admin";

export type RefundState =
  | { status: "idle" }
  | { status: "ok" }
  | { status: "invalid"; errors: RefundFieldErrors }
  | { status: "rejected"; code: RefundRejectCode | "unexpected" }
  | { status: "signin" };

const REFERENCE = /^[A-Za-z0-9-]{4,24}$/;

/**
 * Asks for a refund of what was received on an underpaid request. The customer and the ticket are decided here from the
 * verified sign-in and row-level security. The account is sealed before it reaches the database, and it is never logged.
 */
export async function requestRefundAction(_previous: RefundState, formData: FormData): Promise<RefundState> {
  const reference = formData.get("reference");
  if (typeof reference !== "string" || !REFERENCE.test(reference)) return { status: "rejected", code: "ticket_not_found" };

  const parsed = parseRefundForm({ accountName: formData.get("accountName"), accountNumber: formData.get("accountNumber"), bankName: formData.get("bankName") });
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };

  const { supabase, user, customer } = await getCurrentCustomer();
  if (!user) return { status: "signin" };
  if (!customer) return { status: "rejected", code: "customer_not_found" };

  // Row-level security returns only this customer's own ticket, so a guessed reference finds nothing.
  const { data: ticket } = await supabase.from("tickets").select("id").eq("reference", reference).maybeSingle();
  if (!ticket) return { status: "rejected", code: "ticket_not_found" };

  try {
    await requestRefund(createAdminClient(), getSensitiveCodec(), { customerId: customer.id, ticketId: String(ticket.id), ticketReference: reference, details: parsed.value });
  } catch (error) {
    if (error instanceof RefundRejectedError) return { status: "rejected", code: error.code };
    // The key setting being wrong is the likeliest cause, and it is logged without any value.
    console.error("refund request failed unexpectedly", { kind: error instanceof Error ? error.name : "unknown" });
    return { status: "rejected", code: "unexpected" };
  }
  revalidatePath(`/account/requests/${reference}`);
  await notifyBusiness("Refund requested", reference);
  return { status: "ok" };
}

export async function withdrawRefundAction(_previous: RefundState, formData: FormData): Promise<RefundState> {
  const reference = formData.get("reference");
  if (typeof reference !== "string" || !REFERENCE.test(reference)) return { status: "rejected", code: "ticket_not_found" };

  const { user, customer } = await getCurrentCustomer();
  if (!user) return { status: "signin" };
  if (!customer) return { status: "rejected", code: "customer_not_found" };

  try {
    await withdrawRefund(createAdminClient(), { customerId: customer.id, ticketReference: reference });
  } catch (error) {
    if (error instanceof RefundRejectedError) return { status: "rejected", code: error.code };
    return { status: "rejected", code: "unexpected" };
  }
  revalidatePath(`/account/requests/${reference}`);
  return { status: "ok" };
}
