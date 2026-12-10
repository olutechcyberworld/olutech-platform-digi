/**
 * The account a refund is paid to, as the customer enters it. The database never sees these values in plain form: the
 * server layer seals them (see refund-db.ts) before the call. The checks here exist to give clear messages.
 */
export type RefundDetails = { accountName: string; accountNumber: string; bankName: string };

export type RefundFieldCode = "required" | "too_short" | "too_long" | "invalid_account_number";
export type RefundFieldErrors = Partial<Record<keyof RefundDetails, RefundFieldCode>>;

/** The field key the sealed refund account is bound to, next to the ticket id (see crypto/sensitive.ts). */
export const REFUND_DETAILS_FIELD = "refund.details";

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function parseRefundForm(raw: { accountName?: unknown; accountNumber?: unknown; bankName?: unknown }): { ok: true; value: RefundDetails } | { ok: false; errors: RefundFieldErrors } {
  const errors: RefundFieldErrors = {};

  const accountName = text(raw.accountName).replace(/\s+/g, " ").trim();
  if (accountName.length === 0) errors.accountName = "required";
  else if (accountName.length < 2) errors.accountName = "too_short";
  else if (accountName.length > 120) errors.accountName = "too_long";

  // Spaces and dashes people type between digits are removed; a Nigerian bank account number is exactly ten digits.
  const accountNumber = text(raw.accountNumber).replace(/[\s-]/g, "");
  if (accountNumber.length === 0) errors.accountNumber = "required";
  else if (!/^\d{10}$/.test(accountNumber)) errors.accountNumber = "invalid_account_number";

  const bankName = text(raw.bankName).replace(/\s+/g, " ").trim();
  if (bankName.length === 0) errors.bankName = "required";
  else if (bankName.length < 2) errors.bankName = "too_short";
  else if (bankName.length > 80) errors.bankName = "too_long";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { accountName, accountNumber, bankName } };
}
