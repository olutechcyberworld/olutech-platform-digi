import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { ClaimInput } from "./claim";

/** Codes the database function `claim_payment` can raise. Anything else is treated as an unexpected failure. */
export const CLAIM_REJECT_CODES = [
  "customer_not_found",
  "invalid_sender_name",
  "invalid_amount",
  "invalid_time",
  "payment_not_found",
  "not_claimable",
  "refund_pending",
] as const;
export type ClaimRejectCode = (typeof CLAIM_REJECT_CODES)[number];

export class ClaimRejectedError extends Error {
  constructor(readonly code: ClaimRejectCode) {
    super(`claim rejected: ${code}`);
    this.name = "ClaimRejectedError";
  }
}

const resultRow = z.object({ out_status: z.string(), out_payment_reference: z.string(), out_ticket_reference: z.string() });

export function claimRejectionFromMessage(message: string): ClaimRejectedError | null {
  const code = /claim_payment: ([a-z_]+)/.exec(message)?.[1];
  return code && (CLAIM_REJECT_CODES as readonly string[]).includes(code) ? new ClaimRejectedError(code as ClaimRejectCode) : null;
}

/** Server code only: pass the admin client. The customer id must come from the verified session, never from the browser. */
export async function claimPayment(
  client: SupabaseClient,
  args: { customerId: string; paymentReference: string; claim: ClaimInput },
): Promise<{ status: string; paymentReference: string; ticketReference: string }> {
  const { data, error } = await client.rpc("claim_payment", {
    p_customer_id: args.customerId,
    p_payment_reference: args.paymentReference,
    p_sender_name: args.claim.senderName,
    p_amount_minor: args.claim.amountMinor,
    p_transferred_at: args.claim.transferredAt.toISOString(),
  });
  if (error) {
    const known = claimRejectionFromMessage(error.message);
    // Only the error code is logged: a database message can quote the row, which holds the sender's name.
    if (!known) console.error("claim_payment failed", { code: error.code });
    throw known ?? new Error("The payment details could not be saved.");
  }
  const row = resultRow.parse(Array.isArray(data) ? data[0] : data);
  return { status: row.out_status, paymentReference: row.out_payment_reference, ticketReference: row.out_ticket_reference };
}
