/** Plain messages for staff, keyed by `function.reason`, the codes the payment functions raise. */
const MESSAGES: Record<string, string> = {
  "payments.not_allowed": "You need to be signed in as an operator or admin with two-step verification to do this.",
  "record_bank_credit.duplicate_bank_reference": "A credit with this bank reference is already recorded.",
  "record_bank_credit.invalid_amount": "Enter an amount above zero.",
  "record_bank_credit.invalid_time": "The credit time must be within the last 400 days and not in the future.",
  "record_bank_credit.invalid_sender_name": "The sender name is too long (120 characters at most).",
  "record_bank_credit.invalid_narration": "The narration is too long (300 characters at most).",
  "record_bank_credit.invalid_bank_reference": "The bank reference is too long (80 characters at most).",
  "confirm_payment.payment_not_found": "That payment was not found, or its ticket has been purged.",
  "confirm_payment.not_your_ticket": "This ticket is assigned to another operator. Ask an admin to confirm it.",
  "confirm_payment.not_confirmable": "This payment is not waiting for confirmation any more. Reload the page.",
  "confirm_payment.credit_not_found": "That bank credit was not found. Reload the page.",
  "confirm_payment.currency_mismatch": "The credit and the payment are in different currencies.",
  "confirm_payment.credit_already_used": "That credit already confirmed another payment. One credit can match one payment.",
  "confirm_payment.credit_before_request": "That credit arrived before this request was made, so it cannot be for this request.",
  "reopen_payment.invalid_reason": "Give a reason of 5 to 300 characters.",
  "reopen_payment.payment_not_found": "That payment was not found, or its ticket has been purged.",
  "reopen_payment.not_your_ticket": "This ticket is assigned to another operator. Ask an admin to reopen it.",
  "reopen_payment.not_expired": "Only an expired payment can be reopened.",
  "reconciliation.invalid_range": "Choose a start date that is not after the end date, at most 92 days apart.",
  "workflow.not_allowed": "You need to be signed in as an operator or admin with two-step verification to do this.",
  "workflow.ticket_not_found": "That request was not found, or it has already been purged.",
  "workflow.not_your_ticket": "This request is assigned to another operator. An admin can act on it.",
  "workflow.not_in_work": "This request is not with the operator at the moment, so this cannot be done now.",
  "workflow.type_not_allowed": "Deliverables must be a PDF or a Word document.",
  "workflow.empty_file": "That file is empty.",
  "workflow.too_large": "That file is too large (15 MB at most).",
  "workflow.invalid_filename": "The file name is not usable. Rename the file and try again.",
  "workflow.invalid_checksum": "The file could not be checked. Try uploading it again.",
  "workflow.invalid_path": "The file could not be stored. Try uploading it again.",
  "workflow.too_many_files": "There are already five deliverables. Remove one first.",
  "workflow.attachments_too_large": "Together the deliverables would be over 20 MB, which is too large for one email. Remove a file or make it smaller.",
  "workflow.document_not_found": "That file was not found, or it has been deleted.",
  "workflow.no_deliverable": "Upload at least one deliverable before sending.",
  "workflow.no_verified_email": "This customer has no verified email address, so the files cannot be emailed.",
  "workflow.delivery_mode_not_supported": "This service delivers by expiring link, which is not built yet. Ask the developer.",
  "workflow.delivery_not_found": "That delivery was not found.",
  "workflow.delivery_not_open": "That delivery has already been recorded.",
  "workflow.invalid_notes": "The notes are too long (300 characters at most).",
  "workflow.task_not_found": "That task was not found.",
  "workflow.task_closed": "That task has already been signed off.",
};
const GENERIC = "That did not work. Reload the page and try again. If it keeps failing, tell the developer the time it happened.";

/** The `function.reason` key for a database error message such as "confirm_payment: credit_already_used", or null. */
export function staffErrorKey(message: string): string | null {
  const m = /^(?:.*?\b)?(payments|record_bank_credit|confirm_payment|reopen_payment|reconciliation|workflow): ([a-z_]+)/.exec(message);
  const key = m ? `${m[1]}.${m[2]}` : null;
  return key && key in MESSAGES ? key : null;
}

export function staffErrorMessage(key: string | null | undefined): string {
  return (key && MESSAGES[key]) || GENERIC;
}
