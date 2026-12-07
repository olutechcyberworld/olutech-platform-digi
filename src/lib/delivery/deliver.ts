import type { SupabaseClient } from "@supabase/supabase-js";
import { sha256Hex } from "@/lib/files/checksum";
import type { FileStorage } from "@/lib/files/storage";
import { beginDelivery, finishDelivery } from "@/lib/documents/db";
import { MAX_ATTACHMENT_BYTES, type EmailProvider } from "@/lib/email/types";
import { composeDeliveryEmail } from "./email";

export type DeliveryOutcome =
  | { ok: true; purgeDueAt: string | null }
  | { ok: false; error: "checksum_mismatch" | "file_unreadable" | "attachments_too_large" | "send_failed" | "not_recorded"; retryable: boolean };

/**
 * Sends a ticket's deliverables to the customer and records the result.
 *
 * 1. The staff member's own client begins the delivery, so the database checks who they are, that the ticket is in work,
 *    that the customer's email is verified, and that there is something to send.
 * 2. Each file is read back from storage and its checksum compared with the one stored when it was uploaded.
 * 3. One email goes to the one verified address, with a key that is the same on every retry of this delivery.
 * 4. The server layer records the result. Only a recorded send moves the ticket to delivered and starts the grace period.
 */
export async function deliverTicket(
  deps: { staff: SupabaseClient; admin: SupabaseClient; storage: FileStorage; email: EmailProvider; staffId: string; siteUrl: string; now?: () => Date },
  ticketId: string,
): Promise<DeliveryOutcome> {
  const now = deps.now ?? (() => new Date());
  const begun = await beginDelivery(deps.staff, ticketId);

  const fail = async (error: Extract<DeliveryOutcome, { ok: false }>["error"], retryable: boolean): Promise<DeliveryOutcome> => {
    await finishDelivery(deps.admin, { deliveryId: begun.deliveryId, staffId: deps.staffId, ok: false, error });
    return { ok: false, error, retryable };
  };

  const attachments: { filename: string; content: Uint8Array }[] = [];
  let total = 0;
  for (const doc of begun.documents) {
    let bytes: Uint8Array;
    try {
      bytes = await deps.storage.get(doc.path);
    } catch {
      return fail("file_unreadable", true);
    }
    if ((await sha256Hex(bytes)) !== doc.checksum) return fail("checksum_mismatch", false);
    total += bytes.length;
    attachments.push({ filename: doc.filename, content: bytes });
  }
  if (total > MAX_ATTACHMENT_BYTES) return fail("attachments_too_large", false);

  const sentAt = now();
  const deleteOn = new Date(sentAt.getTime() + begun.graceDays * 86_400_000);
  const message = composeDeliveryEmail({ reference: begun.ticketReference, fileNames: attachments.map((a) => a.filename), deleteOn, siteUrl: deps.siteUrl });
  const result = await deps.email.send({
    to: begun.customerEmail,
    subject: message.subject,
    text: message.text,
    html: message.html,
    attachments,
    idempotencyKey: `delivery-${begun.deliveryId}`,
    tags: { kind: "delivery" },
  });

  if (!result.ok) {
    await finishDelivery(deps.admin, { deliveryId: begun.deliveryId, staffId: deps.staffId, ok: false, error: result.error });
    return { ok: false, error: "send_failed", retryable: result.retryable };
  }

  try {
    const purgeDueAt = await finishDelivery(deps.admin, { deliveryId: begun.deliveryId, staffId: deps.staffId, ok: true, providerMessageId: result.providerMessageId });
    return { ok: true, purgeDueAt };
  } catch {
    // The email went out but the record did not save. Pressing send again reuses the same delivery and the same
    // idempotency key, so the provider does not send it twice.
    return { ok: false, error: "not_recorded", retryable: true };
  }
}
