"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { StaffActionState } from "@/components/staff/action-form";
import { requireStaff } from "@/lib/staff/context";
import { parseConfirmForm, parseCreditForm, parseReopenForm } from "@/lib/staff/forms";
import { staffErrorMessage } from "@/lib/staff/messages";
import { confirmPayment, recordBankCredit, reopenPayment, StaffDbError } from "@/lib/staff/payments-db";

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
