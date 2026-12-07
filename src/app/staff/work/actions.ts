"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { StaffActionState } from "@/components/staff/action-form";
import { getSensitiveCodec } from "@/lib/crypto/config";
import { fromPgBytea } from "@/lib/crypto/bytea";
import { deliverTicket, type DeliveryOutcome } from "@/lib/delivery/deliver";
import { attestDeletion, loadTicketDetail, registerDeliverable, removeDeliverable } from "@/lib/documents/db";
import { getEmailProvider } from "@/lib/email";
import type { EmailProvider } from "@/lib/email/types";
import { sha256Hex } from "@/lib/files/checksum";
import { checkFile, MIME } from "@/lib/files/detect";
import { sanitizeFilename } from "@/lib/files/names";
import { createSupabaseStorage, newObjectPath } from "@/lib/files/storage";
import { getPublicEnv } from "@/lib/env/public";
import { describeUnexpected } from "@/lib/staff/diagnostics";
import { requireStaff } from "@/lib/staff/context";
import { staffErrorMessage } from "@/lib/staff/messages";
import { StaffDbError } from "@/lib/staff/payments-db";
import { DELIVERY_PROBLEMS, FILE_PROBLEMS, REVEAL_REASONS } from "@/lib/staff/work-text";
import { createAdminClient } from "@/lib/supabase/admin";

// Every action checks the staff member for itself, and the database refuses each call without two-step verification.

const REFERENCE = /^[A-Za-z0-9-]{4,24}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DELIVERABLE_BYTES = 15 * 1024 * 1024;
const DELIVERABLE_TYPES = [MIME.pdf, MIME.docx, MIME.doc];

const refusal = (e: unknown): StaffActionState => {
  // A planned refusal has a key and a plain message. Anything else is logged by kind only, so it can be traced without
  // writing a customer's details to the log.
  if (!(e instanceof StaffDbError)) console.error("staff action failed unexpectedly", describeUnexpected(e));
  return { status: "error", message: staffErrorMessage(e instanceof StaffDbError ? e.key : null) };
};
const error = (message: string): StaffActionState => ({ status: "error", message });

/** The operator adds a finished document to a ticket. It is checked, stored under a random name, then recorded. */
export async function uploadDeliverableAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const reference = formData.get("reference");
  const ticketId = formData.get("ticketId");
  const file = formData.get("file");
  if (typeof reference !== "string" || !REFERENCE.test(reference) || typeof ticketId !== "string" || !UUID.test(ticketId)) return error("That request could not be identified. Reload the page.");
  if (!(file instanceof File) || file.size === 0) return error("Choose a file first.");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkFile({ declaredMime: file.type, bytes, accept: DELIVERABLE_TYPES, maxBytes: MAX_DELIVERABLE_BYTES });
  if (!check.ok) return error(FILE_PROBLEMS[check.code]);

  const storage = createSupabaseStorage(createAdminClient());
  const path = newObjectPath(ticketId);
  try {
    await storage.put(path, bytes, check.mime);
  } catch {
    return error("The file could not be stored. Try again.");
  }
  try {
    await registerDeliverable(supabase, { ticketId, path, filename: sanitizeFilename(file.name), mime: check.mime, sizeBytes: bytes.length, checksum: await sha256Hex(bytes) });
  } catch (e) {
    await storage.remove([path]).catch(() => undefined);
    return refusal(e);
  }
  revalidatePath(`/staff/work/${reference}`);
  redirect(`/staff/work/${reference}?done=uploaded`);
}

export async function removeDeliverableAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const reference = formData.get("reference");
  const documentId = formData.get("documentId");
  if (typeof reference !== "string" || !REFERENCE.test(reference) || typeof documentId !== "string" || !UUID.test(documentId)) return error("That file could not be identified. Reload the page.");
  try {
    const path = await removeDeliverable(supabase, documentId);
    await createSupabaseStorage(createAdminClient()).remove([path]).catch(() => undefined);
  } catch (e) {
    return refusal(e);
  }
  revalidatePath(`/staff/work/${reference}`);
  redirect(`/staff/work/${reference}?done=removed`);
}

/** Emails the files to the customer, then records the result. Only a recorded send moves the ticket to delivered. */
export async function sendDeliveryAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase, staff } = await requireStaff();
  const reference = formData.get("reference");
  const ticketId = formData.get("ticketId");
  if (typeof reference !== "string" || !REFERENCE.test(reference) || typeof ticketId !== "string" || !UUID.test(ticketId)) return error("That request could not be identified. Reload the page.");

  // The email service is set up first and on its own, so a missing setting is reported as that and not as a vague failure.
  let email: EmailProvider;
  try {
    email = getEmailProvider();
  } catch (e) {
    // This message names the settings that are wrong and never their values.
    console.error("email is not set up:", e instanceof Error ? e.message : "unknown problem");
    return error("Email is not set up on this server, so nothing was sent. Check EMAIL_PROVIDER and EMAIL_FROM (and RESEND_API_KEY if you use Resend) in .env.local, then restart the server.");
  }

  const admin = createAdminClient();
  let outcome: DeliveryOutcome;
  try {
    outcome = await deliverTicket(
      { staff: supabase, admin, storage: createSupabaseStorage(admin), email, staffId: staff.id, siteUrl: getPublicEnv().NEXT_PUBLIC_SITE_URL },
      ticketId,
    );
  } catch (e) {
    return refusal(e);
  }
  if (!outcome.ok) return error(DELIVERY_PROBLEMS[outcome.error]);
  revalidatePath(`/staff/work/${reference}`);
  redirect(`/staff/work/${reference}?done=sent`);
}

export type RevealState = StaffActionState | { status: "ok"; fields: { key: string; value: unknown }[] };

/**
 * Shows the customer's sensitive answers to the staff member who asks, for a stated reason. The database logs every read
 * before it returns anything. The values are returned to this one screen and are not stored or put in a link.
 */
export async function revealPersonalDetailsAction(_previous: RevealState, formData: FormData): Promise<RevealState> {
  const { supabase, staff } = await requireStaff();
  const reference = formData.get("reference");
  const reason = formData.get("reason");
  if (typeof reference !== "string" || !REFERENCE.test(reference)) return error("That request could not be identified. Reload the page.");
  if (typeof reason !== "string" || !(REVEAL_REASONS as readonly string[]).includes(reason)) return error("Choose why you need to see these details.");

  try {
    // This call is the access check: the database refuses it unless this staff member may work on this ticket.
    const detail = await loadTicketDetail(supabase, reference);
    const admin = createAdminClient();
    const { data, error: readError } = await admin.rpc("read_sensitive_answers", { p_ticket_id: detail.ticket.id, p_actor_staff_id: staff.id, p_reason: reason });
    if (readError) {
      console.error("sensitive read failed", { code: readError.code });
      return error("The details could not be read. Try again.");
    }
    const codec = getSensitiveCodec();
    const fields: { key: string; value: unknown }[] = [];
    for (const row of (data ?? []) as { field_key: string; ciphertext: unknown; key_id: string }[]) {
      fields.push({ key: row.field_key, value: await codec.decrypt({ ticketId: detail.ticket.id, fieldKey: row.field_key, ciphertext: fromPgBytea(row.ciphertext), keyId: row.key_id }) });
    }
    return { status: "ok", fields };
  } catch (e) {
    if (e instanceof StaffDbError) return refusal(e);
    console.error("sensitive details could not be shown");
    return error("The details could not be shown. Check that the encryption key is set, then try again.");
  }
}

export async function attestDeletionAction(_previous: StaffActionState, formData: FormData): Promise<StaffActionState> {
  const { supabase } = await requireStaff();
  const taskId = formData.get("taskId");
  const notes = formData.get("notes");
  if (typeof taskId !== "string" || !UUID.test(taskId)) return error("That task could not be identified. Reload the page.");
  try {
    await attestDeletion(supabase, taskId, typeof notes === "string" && notes.trim() ? notes.trim() : null);
  } catch (e) {
    return refusal(e);
  }
  revalidatePath("/staff/work");
  redirect("/staff/work?done=attested");
}
