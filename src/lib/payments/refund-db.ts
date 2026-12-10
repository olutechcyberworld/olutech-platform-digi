import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { toPgBytea } from "@/lib/crypto/bytea";
import type { SensitiveCodec } from "@/lib/crypto/sensitive";
import { REFUND_DETAILS_FIELD, type RefundDetails } from "./refund";

/** Codes the database functions `request_refund` and `withdraw_refund_request` can raise. Anything else is unexpected. */
export const REFUND_REJECT_CODES = ["customer_not_found", "ticket_not_found", "not_underpaid", "already_requested", "invalid_details", "no_open_request"] as const;
export type RefundRejectCode = (typeof REFUND_REJECT_CODES)[number];

export class RefundRejectedError extends Error {
  constructor(readonly code: RefundRejectCode) {
    super(`refund rejected: ${code}`);
    this.name = "RefundRejectedError";
  }
}

export function refundRejectionFromMessage(message: string): RefundRejectedError | null {
  const code = /refund_request: ([a-z_]+)/.exec(message)?.[1];
  return code && (REFUND_REJECT_CODES as readonly string[]).includes(code) ? new RefundRejectedError(code as RefundRejectCode) : null;
}

const resultRow = z.object({ out_refund_status: z.string(), out_amount_minor: z.number().int() });
const stored = z.object({ accountName: z.string(), accountNumber: z.string(), bankName: z.string() });

/**
 * Server code only: pass the admin client. The customer id must come from the verified session, never from the browser.
 * The account is sealed here, bound to the ticket, so the database only ever holds ciphertext. Errors are logged by code
 * only: a database message can quote a row.
 */
export async function requestRefund(
  client: SupabaseClient,
  codec: SensitiveCodec,
  args: { customerId: string; ticketId: string; ticketReference: string; details: RefundDetails },
): Promise<{ status: string; amountMinor: number }> {
  const sealed = await codec.encrypt({ ticketId: args.ticketId, fieldKey: REFUND_DETAILS_FIELD, value: { ...args.details } });
  const { data, error } = await client.rpc("request_refund", {
    p_customer_id: args.customerId,
    p_ticket_reference: args.ticketReference,
    p_ciphertext: toPgBytea(sealed.ciphertext),
    p_key_id: sealed.keyId,
  });
  if (error) {
    const known = refundRejectionFromMessage(error.message);
    if (!known) console.error("request_refund failed", { code: error.code });
    throw known ?? new Error("The refund request could not be saved.");
  }
  const row = resultRow.parse(Array.isArray(data) ? data[0] : data);
  return { status: row.out_refund_status, amountMinor: row.out_amount_minor };
}

export async function withdrawRefund(client: SupabaseClient, args: { customerId: string; ticketReference: string }): Promise<void> {
  const { error } = await client.rpc("withdraw_refund_request", { p_customer_id: args.customerId, p_ticket_reference: args.ticketReference });
  if (error) {
    const known = refundRejectionFromMessage(error.message);
    if (!known) console.error("withdraw_refund_request failed", { code: error.code });
    throw known ?? new Error("The refund request could not be withdrawn.");
  }
}

/** Opens a sealed refund account. The ticket id must be the one the database returned with it. */
export async function openRefundDetails(codec: SensitiveCodec, args: { ticketId: string; ciphertext: Uint8Array; keyId: string }): Promise<RefundDetails> {
  const value = await codec.decrypt({ ticketId: args.ticketId, fieldKey: REFUND_DETAILS_FIELD, ciphertext: args.ciphertext, keyId: args.keyId });
  return stored.parse(value);
}
