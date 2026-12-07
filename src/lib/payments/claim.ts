import { parseLagosDateTime } from "@/lib/dates";
import { parseNairaToMinor } from "@/lib/money";

/** What a customer says about their transfer. The database repeats every check below, so this is for clear messages. */
export type ClaimInput = { senderName: string; amountMinor: number; transferredAt: Date };

export type ClaimFieldCode = "required" | "too_short" | "too_long" | "invalid_amount" | "invalid_time" | "future_time" | "old_time";
export type ClaimFieldErrors = Partial<Record<"senderName" | "amount" | "transferredAt", ClaimFieldCode>>;

const FUTURE_SLACK_MS = 10 * 60_000;
const OLDEST_MS = 30 * 86_400_000;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function parseClaimForm(
  raw: { senderName?: unknown; amount?: unknown; transferredAt?: unknown },
  now: Date = new Date(),
): { ok: true; value: ClaimInput } | { ok: false; errors: ClaimFieldErrors } {
  const errors: ClaimFieldErrors = {};

  const senderName = text(raw.senderName).replace(/\s+/g, " ").trim();
  if (senderName.length === 0) errors.senderName = "required";
  else if (senderName.length < 2) errors.senderName = "too_short";
  else if (senderName.length > 120) errors.senderName = "too_long";

  const amountText = text(raw.amount);
  const amountMinor = amountText.trim() === "" ? null : parseNairaToMinor(amountText);
  if (amountText.trim() === "") errors.amount = "required";
  else if (amountMinor === null) errors.amount = "invalid_amount";

  const timeText = text(raw.transferredAt);
  const transferredAt = timeText.trim() === "" ? null : parseLagosDateTime(timeText);
  if (timeText.trim() === "") errors.transferredAt = "required";
  else if (!transferredAt) errors.transferredAt = "invalid_time";
  else if (transferredAt.getTime() > now.getTime() + FUTURE_SLACK_MS) errors.transferredAt = "future_time";
  else if (transferredAt.getTime() < now.getTime() - OLDEST_MS) errors.transferredAt = "old_time";

  if (Object.keys(errors).length > 0 || amountMinor === null || transferredAt === null) return { ok: false, errors };
  return { ok: true, value: { senderName, amountMinor, transferredAt } };
}
