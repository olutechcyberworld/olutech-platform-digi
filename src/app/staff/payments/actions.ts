"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { StaffActionState } from "@/components/staff/action-form";
import { requireStaff } from "@/lib/staff/context";
import { fromPgBytea } from "@/lib/crypto/bytea";
import { getSensitiveCodec } from "@/lib/crypto/config";
import { openRefundDetails } from "@/lib/payments/refund-db";
import type { RefundDetails } from "@/lib/payments/refund";
import { describeUnexpected } from "@/lib/staff/diagnostics";
import { parseConfirmForm, parseCreditForm, parseRefundIdForm, parseRefundPaidForm, parseReopenForm } from "@/lib/staff/forms";
import { staffErrorMessage } from "@/lib/staff/messages";
import { confirmPayment, confirmTopup, recordBankCredit, recordRefundPaid, refundForPayout, reopenPayment, StaffDbError } from "@/lib/staff/payments-db";
import { createAdminClient } from "@/lib/supabase/admin";

// Each action checks the staff member for itself. A page that rendered is no proof the caller is still allowed, and the
// database independently refuses every one of these calls without two-step verification.

const refusal = (error: unknown): StaffActionState => ({ status: "error", message: staffErrorMessage(error instanceof StaffDbError ? error.key : null) });

export async function recordCreditAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const parsed = parseCreditForm({
    amount: formData.get("amount"), creditedAt: formData.get("creditedAt"), senderName: formData.get("senderName"),
    narration: formData.get("narration"), bankReference: formData.get("bankReference"),
  });
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await recordBankCredit(supabase, parsed.value);
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/staff/payments");
  redirect("/staff/payments?done=credit");
}

export async function confirmPaymentAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const parsed = parseConfirmForm({ paymentId: formData.get("paymentId"), creditId: formData.get("creditId") });
  if (!parsed.ok) return { status: "error", message: parsed.message };
  let status: string;
  try {
    status = (await confirmPayment(supabase, parsed.value.paymentId, parsed.value.creditId)).status;
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/staff/payments");
  redirect(`/staff/payments?done=${status === "underpaid" ? "underpaid" : status === "overpaid" ? "overpaid" : "paid"}`);
}

export async function reopenPaymentAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const parsed = parseReopenForm({ paymentId: formData.get("paymentId"), reason: formData.get("reason") });
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await reopenPayment(supabase, parsed.value.paymentId, parsed.value.reason);
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/staff/payments");
  redirect("/staff/payments?done=reopened");
}

/** Confirms a top-up against its own bank credit. A part top-up leaves the payment underpaid; the last one starts work. */
export async function confirmTopupAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const parsed = parseConfirmForm({ paymentId: formData.get("paymentId"), creditId: formData.get("creditId") });
  if (!parsed.ok) return { status: "error", message: parsed.message };
  let status: string;
  try {
    status = (await confirmTopup(supabase, parsed.value.paymentId, parsed.value.creditId)).status;
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/staff/payments");
  redirect(`/staff/payments?done=${status === "underpaid" ? "topup_part" : status === "overpaid" ? "overpaid" : "paid"}`);
}

export type RefundRevealState =
  | StaffActionState
  | { status: "ok"; details: RefundDetails; ticketReference: string; amountMinor: number; currency: string };

/**
 * Shows the account a refund is to be paid to. Admin only: the database refuses anyone else before anything is read.
 * The read is logged with its reason before the sealed details are returned, and the values go to this one screen only.
 */
export async function revealRefundAccountAction(_previous: RefundRevealState, formData: FormData): Promise<RefundRevealState> {
  const { supabase, staff } = await requireStaff();
  const parsed = parseRefundIdForm({ refundId: formData.get("refundId") });
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    const target = await refundForPayout(supabase, parsed.value.refundId);
    if (!target.hasDetails) return { status: "error", message: staffErrorMessage("refunds.details_unavailable") };
    const { data, error } = await createAdminClient().rpc("read_refund_details", { p_refund_id: parsed.value.refundId, p_actor_staff_id: staff.id, p_reason: "Paying a refund" });
    if (error) {
      console.error("refund details read failed", { code: error.code });
      return { status: "error", message: staffErrorMessage("refunds.details_unreadable") };
    }
    const row = (Array.isArray(data) ? data[0] : data) as { out_ticket_id: string; out_ciphertext: unknown; out_key_id: string } | null | undefined;
    if (!row) return { status: "error", message: staffErrorMessage("refunds.details_unavailable") };
    const details = await openRefundDetails(getSensitiveCodec(), { ticketId: row.out_ticket_id, ciphertext: fromPgBytea(row.out_ciphertext), keyId: row.out_key_id });
    return { status: "ok", details, ticketReference: target.ticketReference, amountMinor: target.amountMinor, currency: target.currency };
  } catch (error) {
    if (error instanceof StaffDbError) return refusal(error);
    console.error("refund details could not be shown", describeUnexpected(error));
    return { status: "error", message: staffErrorMessage("refunds.details_unreadable") };
  }
}

/** Records that the refund was sent from the bank. Admin only. The sealed details are wiped by the database. */
export async function recordRefundPaidAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const parsed = parseRefundPaidForm({ refundId: formData.get("refundId"), bankReference: formData.get("bankReference") });
  if (!parsed.ok) return { status: "error", message: parsed.message };
  try {
    await recordRefundPaid(supabase, parsed.value.refundId, parsed.value.bankReference);
  } catch (error) {
    return refusal(error);
  }
  revalidatePath("/staff/payments");
  redirect("/staff/payments?done=refunded");
}
