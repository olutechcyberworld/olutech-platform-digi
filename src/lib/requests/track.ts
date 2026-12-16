/**
 * Where a request stands on the four steps every customer sees: payment, preparing the documents, delivered, completed.
 * These are the stages of the service workflow (config/services/cv.v1.json) as the customer meets them.
 */
export const TRACK_STEPS = ["payment", "preparing", "delivered", "completed"] as const;
export type TrackStep = (typeof TRACK_STEPS)[number];
export type TrackState = "done" | "current" | "todo";

export type TrackInput = {
  ticketStatus: string;
  paymentStatus: string | null | undefined;
  purged: boolean;
};

/** Payments that end a request without a result: there is no road ahead to draw. */
const NO_ROAD_PAYMENT = new Set(["refunded", "partially_refunded", "failed", "expired"]);
const NO_ROAD_TICKET = new Set(["expired", "closed"]);

/**
 * How many steps are finished (0 to 4), or null where no road should be drawn because the request has ended without a
 * result. At 4 every step is done. Anything the screens do not know yet is read from the payment alone, so a status added
 * later never shows a wrong step as finished.
 */
export function stepsFinished({ ticketStatus, paymentStatus, purged }: TrackInput): number | null {
  if (ticketStatus === "completed" || purged) return 4;
  if (NO_ROAD_TICKET.has(ticketStatus)) return null;
  if (paymentStatus && NO_ROAD_PAYMENT.has(paymentStatus)) return null;
  if (ticketStatus === "delivered") return 2;
  // Work only begins after the payment is confirmed, so these statuses mean "paid" even where the payment itself is not at hand.
  if (ticketStatus === "in_progress" || ticketStatus === "in_review" || ticketStatus === "on_hold") return 1;
  if (paymentStatus === "paid" || paymentStatus === "overpaid") return 1;
  return 0;
}

export function trackStates(finished: number): TrackState[] {
  return TRACK_STEPS.map((_, i) => (i < finished ? "done" : i === finished ? "current" : "todo"));
}
