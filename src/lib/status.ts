/** How a ticket or payment status is shown: the words, and the tone of the mark beside them. */
export type StatusTone = "ok" | "wait" | "warn" | "bad" | "neutral";

const TONES: Record<string, StatusTone> = {
  // done, or good
  paid: "ok", overpaid: "ok", delivered: "ok", completed: "ok", refunded: "ok", sent: "ok", approved: "ok",
  // waiting on someone
  pending: "wait", awaiting_confirmation: "wait", awaiting_payment: "wait", awaiting_customer: "wait", in_progress: "wait",
  in_review: "wait", new: "wait", queued: "wait", requested: "wait",
  // needs attention
  underpaid: "warn", partially_refunded: "warn", on_hold: "warn",
  // went wrong
  failed: "bad", rejected: "bad",
  // closed without a result
  expired: "neutral", closed: "neutral", withdrawn: "neutral",
};

/** Every status that has been given a tone on purpose. Anything else reads as neutral. */
export const KNOWN_STATUSES = Object.keys(TONES);

export function statusTone(status: string): StatusTone {
  return TONES[status] ?? "neutral";
}

/** "awaiting_confirmation" becomes "awaiting confirmation". */
export function statusLabel(status: string): string {
  return status.replaceAll("_", " ");
}
