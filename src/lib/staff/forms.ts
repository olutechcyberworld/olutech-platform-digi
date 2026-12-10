import { parseLagosDateTime } from "@/lib/dates";
import { parseNairaToMinor } from "@/lib/money";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const clean = (v: unknown) => str(v).replace(/\s+/g, " ").trim();

export type FormResult<T> = { ok: true; value: T } | { ok: false; message: string };

export type CreditInput = { amountMinor: number; creditedAt: Date; senderName: string | null; narration: string | null; bankReference: string | null };

/** The fields of the record-a-bank-credit form. The database repeats these checks. */
export function parseCreditForm(raw: Record<string, unknown>, now: Date = new Date()): FormResult<CreditInput> {
  const amountMinor = parseNairaToMinor(str(raw.amount));
  if (amountMinor === null) return { ok: false, message: "Enter the amount as shown on the bank statement, for example 5000 or 5,000.50." };
  const creditedAt = parseLagosDateTime(str(raw.creditedAt));
  if (!creditedAt) return { ok: false, message: "Enter the date and time of the credit." };
  if (creditedAt.getTime() > now.getTime() + 86_400_000) return { ok: false, message: "The credit time cannot be in the future." };
  const senderName = clean(raw.senderName) || null;
  const narration = clean(raw.narration) || null;
  const bankReference = clean(raw.bankReference) || null;
  if (senderName && senderName.length > 120) return { ok: false, message: "The sender name is too long (120 characters at most)." };
  if (narration && narration.length > 300) return { ok: false, message: "The narration is too long (300 characters at most)." };
  if (bankReference && bankReference.length > 80) return { ok: false, message: "The bank reference is too long (80 characters at most)." };
  return { ok: true, value: { amountMinor, creditedAt, senderName, narration, bankReference } };
}

export function parseConfirmForm(raw: Record<string, unknown>): FormResult<{ paymentId: string; creditId: string }> {
  const paymentId = str(raw.paymentId);
  const creditId = str(raw.creditId);
  if (!UUID.test(paymentId)) return { ok: false, message: "That payment could not be identified. Reload the page." };
  if (!UUID.test(creditId)) return { ok: false, message: "Choose the bank credit that paid for this request." };
  return { ok: true, value: { paymentId, creditId } };
}

export function parseReopenForm(raw: Record<string, unknown>): FormResult<{ paymentId: string; reason: string }> {
  const paymentId = str(raw.paymentId);
  const reason = clean(raw.reason);
  if (!UUID.test(paymentId)) return { ok: false, message: "That payment could not be identified. Reload the page." };
  if (reason.length < 5 || reason.length > 300) return { ok: false, message: "Give a reason of 5 to 300 characters." };
  return { ok: true, value: { paymentId, reason } };
}

/** The refund payout form: which refund, and the bank reference of the transfer that paid it. The database repeats the checks. */
export function parseRefundPaidForm(raw: Record<string, unknown>): FormResult<{ refundId: string; bankReference: string }> {
  const refundId = str(raw.refundId);
  const bankReference = clean(raw.bankReference);
  if (!UUID.test(refundId)) return { ok: false, message: "That refund could not be identified. Reload the page." };
  if (bankReference.length < 3 || bankReference.length > 80) return { ok: false, message: "Enter the bank reference or session ID of the refund transfer (3 to 80 characters)." };
  return { ok: true, value: { refundId, bankReference } };
}

export function parseRefundIdForm(raw: Record<string, unknown>): FormResult<{ refundId: string }> {
  const refundId = str(raw.refundId);
  if (!UUID.test(refundId)) return { ok: false, message: "That refund could not be identified. Reload the page." };
  return { ok: true, value: { refundId } };
}
