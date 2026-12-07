import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { staffErrorKey } from "./messages";

/** A database refusal, carrying the `function.reason` key staff messages are looked up by (null when unexpected). */
export class StaffDbError extends Error {
  constructor(readonly key: string | null) {
    super(key ?? "unexpected staff database error");
    this.name = "StaffDbError";
  }
}

const id = z.string().uuid();
const ts = z.string();
const money = z.number().int();

const queueRow = z.object({
  payment_id: id, payment_reference: z.string(), ticket_reference: z.string(), is_test: z.boolean(), status: z.string(), currency: z.string(),
  amount_expected_minor: money, amount_claimed_minor: money.nullable(), sender_name: z.string().nullable(), claimed_paid_at: ts.nullable(),
  created_at: ts, expires_at: ts.nullable(), assignee_id: id.nullable(),
});
const creditRow = z.object({
  credit_id: id, credited_at: ts, amount_minor: money, currency: z.string(), sender_name: z.string().nullable(), narration: z.string().nullable(), bank_reference: z.string().nullable(),
});
const reconRow = z.object({
  kind: z.enum(["confirmed", "open", "unmatched_credit"]), payment_reference: z.string().nullable(), ticket_reference: z.string().nullable(), is_test: z.boolean().nullable(),
  status: z.string().nullable(), currency: z.string().nullable(), amount_expected_minor: money.nullable(), amount_received_minor: money.nullable(),
  sender_name: z.string().nullable(), claimed_paid_at: ts.nullable(), confirmed_at: ts.nullable(), confirmed_by_name: z.string().nullable(),
  credit_id: id.nullable(), credited_at: ts.nullable(), credit_amount_minor: money.nullable(), credit_sender_name: z.string().nullable(),
  credit_narration: z.string().nullable(), bank_reference: z.string().nullable(),
});

export type QueueRow = z.infer<typeof queueRow>;
export type UnmatchedCredit = z.infer<typeof creditRow>;
export type ReconciliationRow = z.infer<typeof reconRow>;

function fail(error: { message: string; code?: string }): never {
  const key = staffErrorKey(error.message);
  // Only the error code is logged: a database message can quote a row that holds a customer's name.
  if (!key) console.error("staff database call failed", { code: error.code });
  throw new StaffDbError(key);
}

/** Every function below takes the signed-in staff member's own client, so the database sees who is calling. */
export async function loadQueue(client: SupabaseClient): Promise<QueueRow[]> {
  const { data, error } = await client.rpc("staff_payment_queue");
  if (error) fail(error);
  return z.array(queueRow).parse(data ?? []);
}

export async function loadUnmatchedCredits(client: SupabaseClient): Promise<UnmatchedCredit[]> {
  const { data, error } = await client.rpc("staff_unmatched_credits");
  if (error) fail(error);
  return z.array(creditRow).parse(data ?? []);
}

export async function loadReconciliation(client: SupabaseClient, from: string, to: string): Promise<ReconciliationRow[]> {
  const { data, error } = await client.rpc("staff_reconciliation", { p_from: from, p_to: to });
  if (error) fail(error);
  return z.array(reconRow).parse(data ?? []);
}

export async function recordBankCredit(
  client: SupabaseClient,
  c: { amountMinor: number; creditedAt: Date; senderName: string | null; narration: string | null; bankReference: string | null },
): Promise<string> {
  const { data, error } = await client.rpc("record_bank_credit", {
    p_credited_at: c.creditedAt.toISOString(), p_amount_minor: c.amountMinor, p_sender_name: c.senderName, p_narration: c.narration, p_bank_reference: c.bankReference,
  });
  if (error) fail(error);
  return id.parse(data);
}

export async function confirmPayment(client: SupabaseClient, paymentId: string, creditId: string): Promise<{ status: string; receivedMinor: number; expectedMinor: number }> {
  const { data, error } = await client.rpc("confirm_payment", { p_payment_id: paymentId, p_bank_credit_id: creditId });
  if (error) fail(error);
  const row = z.object({ out_status: z.string(), out_amount_received_minor: money, out_amount_expected_minor: money }).parse(Array.isArray(data) ? data[0] : data);
  return { status: row.out_status, receivedMinor: row.out_amount_received_minor, expectedMinor: row.out_amount_expected_minor };
}

export async function reopenPayment(client: SupabaseClient, paymentId: string, reason: string): Promise<string> {
  const { data, error } = await client.rpc("reopen_payment", { p_payment_id: paymentId, p_reason: reason });
  if (error) fail(error);
  return z.string().parse(data);
}
