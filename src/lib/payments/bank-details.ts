import { z } from "zod";

/**
 * The business account shown to customers, read from `payment_methods.config`. It is entered by the owner in the SQL
 * editor or the admin console, never in chat. Anything that is not exactly this shape is treated as "not set up", so a
 * half-filled or malformed entry is never shown to a customer.
 */
const config = z
  .object({
    account_name: z.string().trim().min(2).max(120),
    account_number: z.string().regex(/^\d{10}$/, "a Nigerian account number has 10 digits"),
    bank_name: z.string().trim().min(2).max(80),
  })
  .passthrough();

export type BankDetails = { accountName: string; accountNumber: string; bankName: string };

export function bankDetailsFromConfig(value: unknown): BankDetails | null {
  const parsed = config.safeParse(value);
  return parsed.success ? { accountName: parsed.data.account_name, accountNumber: parsed.data.account_number, bankName: parsed.data.bank_name } : null;
}
