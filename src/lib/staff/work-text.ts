import type { DeliveryOutcome } from "@/lib/delivery/deliver";

/** Plain text for the staff work screens. Kept out of the server action file, which may export only async functions. */
export const FILE_PROBLEMS = {
  empty_file: "That file is empty.",
  too_large: "That file is too large (15 MB at most).",
  type_not_allowed: "Deliverables must be a PDF or a Word document.",
  type_mismatch: "That file is not really the type its name says. Save it again from Word and retry.",
} as const;

export const DELIVERY_PROBLEMS: Record<Extract<DeliveryOutcome, { ok: false }>["error"], string> = {
  checksum_mismatch: "A stored file does not match its checksum, so nothing was sent. Remove it and upload it again.",
  file_unreadable: "A stored file could not be read. Try again, and if it keeps failing, upload it again.",
  attachments_too_large: "The files together are too large for one email. Nothing was sent.",
  send_failed: "The email service did not accept the message, so nothing was marked as delivered. Try again in a few minutes.",
  not_recorded: "The email was sent, but saving that failed. Press send again: the same email is not sent twice, and the record is completed.",
};

export const REVEAL_REASONS = ["Preparing the documents", "Checking a detail with the customer", "Correcting a mistake"] as const;

export const DONE_MESSAGES: Record<string, string> = {
  uploaded: "File added. It is checked and stored, and it is not sent until you press Send to customer.",
  removed: "File removed.",
  sent: "Sent. The files were emailed to the customer, and the request is now marked delivered with its deletion date.",
  attested: "Deletion signed off.",
};
