"use server";

import { notifyBusiness } from "@/lib/email/notify-business";
import { revalidatePath } from "next/cache";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { CustomerActionRejected, confirmDelivery, registerUpload, removeUpload, requestRevision, type CustomerReason } from "@/lib/documents/db";
import { sha256Hex } from "@/lib/files/checksum";
import { checkFile } from "@/lib/files/detect";
import { sanitizeFilename } from "@/lib/files/names";
import { createSupabaseStorage, newObjectPath } from "@/lib/files/storage";
import { fileQuestions, loadTicketService } from "@/lib/services/ticket-service";
import { createAdminClient } from "@/lib/supabase/admin";

export type FileRejection = CustomerReason | "no_file" | "type_mismatch" | "storage_failed" | "no_confirmation" | "unexpected";
export type DeliveryActionState = { status: "idle" } | { status: "ok" } | { status: "rejected"; reason: FileRejection } | { status: "signin" };

const REFERENCE = /^[A-Za-z0-9-]{4,24}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rejected = (reason: FileRejection): DeliveryActionState => ({ status: "rejected", reason });

function reasonOf(error: unknown): FileRejection {
  return error instanceof CustomerActionRejected ? error.reason : "unexpected";
}

/**
 * A customer adds a file to one of the file questions on their form. The customer is the verified session's, and the
 * ticket is found through row-level security, so a guessed reference finds nothing. The file is checked against the
 * question's own limits and against what its first bytes say it is, stored under a random name, and only then recorded.
 */
export async function uploadFileAction(_previous: DeliveryActionState, formData: FormData): Promise<DeliveryActionState> {
  const reference = formData.get("reference");
  const fieldKey = formData.get("fieldKey");
  const file = formData.get("file");
  if (typeof reference !== "string" || !REFERENCE.test(reference) || typeof fieldKey !== "string") return rejected("ticket_not_found");
  if (!(file instanceof File) || file.size === 0) return rejected("no_file");

  const { supabase, user, customer } = await getCurrentCustomer();
  if (!user) return { status: "signin" };
  if (!customer) return rejected("customer_not_found");

  const { data: ticket } = await supabase.from("tickets").select("id, service_version_id").eq("reference", reference).maybeSingle();
  if (!ticket) return rejected("ticket_not_found");

  const admin = createAdminClient();
  try {
    const service = await loadTicketService(admin, ticket.id, ticket.service_version_id);
    const question = fileQuestions(service.form, service.plainAnswers, service.labels).find((q) => q.key === fieldKey);
    if (!question) return rejected("unknown_field");

    const bytes = new Uint8Array(await file.arrayBuffer());
    const check = checkFile({ declaredMime: file.type, bytes, accept: question.accept, maxBytes: question.maxBytes });
    if (!check.ok) return rejected(check.code);

    const storage = createSupabaseStorage(admin);
    const path = newObjectPath(ticket.id);
    try {
      await storage.put(path, bytes, check.mime);
    } catch {
      return rejected("storage_failed");
    }
    try {
      await registerUpload(admin, {
        customerId: customer.id, ticketReference: reference, fieldKey, path, filename: sanitizeFilename(file.name), mime: check.mime,
        sizeBytes: bytes.length, checksum: await sha256Hex(bytes),
      });
    } catch (error) {
      // The file must not stay in storage when the database refused it.
      await storage.remove([path]).catch(() => undefined);
      return rejected(reasonOf(error));
    }
  } catch (error) {
    return rejected(reasonOf(error));
  }
  revalidatePath(`/account/requests/${reference}`);
  return { status: "ok" };
}

export async function removeUploadAction(_previous: DeliveryActionState, formData: FormData): Promise<DeliveryActionState> {
  const reference = formData.get("reference");
  const documentId = formData.get("documentId");
  if (typeof reference !== "string" || !REFERENCE.test(reference) || typeof documentId !== "string" || !UUID.test(documentId)) return rejected("document_not_found");

  const { user, customer } = await getCurrentCustomer();
  if (!user) return { status: "signin" };
  if (!customer) return rejected("customer_not_found");

  const admin = createAdminClient();
  try {
    const path = await removeUpload(admin, { customerId: customer.id, documentId });
    // The record is already gone, so a storage hiccup here leaves an orphan for the purge job (patch 0012) rather than an error for the customer.
    await createSupabaseStorage(admin).remove([path]).catch(() => undefined);
  } catch (error) {
    return rejected(reasonOf(error));
  }
  revalidatePath(`/account/requests/${reference}`);
  return { status: "ok" };
}

export async function requestRevisionAction(_previous: DeliveryActionState, formData: FormData): Promise<DeliveryActionState> {
  const reference = formData.get("reference");
  const note = formData.get("note");
  if (typeof reference !== "string" || !REFERENCE.test(reference)) return rejected("ticket_not_found");
  if (typeof note !== "string" || note.trim().length < 5 || note.trim().length > 2000) return rejected("invalid_note");

  const { user, customer } = await getCurrentCustomer();
  if (!user) return { status: "signin" };
  if (!customer) return rejected("customer_not_found");

  try {
    await requestRevision(createAdminClient(), { customerId: customer.id, ticketReference: reference, note: note.trim() });
  } catch (error) {
    return rejected(reasonOf(error));
  }
  revalidatePath(`/account/requests/${reference}`);
  await notifyBusiness("Change requested", reference);
  return { status: "ok" };
}

/** The customer ticks that they have saved their files. Only their own action starts the early deletion (Section 11). */
export async function confirmDeliveryAction(_previous: DeliveryActionState, formData: FormData): Promise<DeliveryActionState> {
  const reference = formData.get("reference");
  if (typeof reference !== "string" || !REFERENCE.test(reference)) return rejected("ticket_not_found");
  if (formData.get("saved") !== "on") return rejected("no_confirmation");

  const { user, customer } = await getCurrentCustomer();
  if (!user) return { status: "signin" };
  if (!customer) return rejected("customer_not_found");

  try {
    await confirmDelivery(createAdminClient(), { customerId: customer.id, ticketReference: reference });
  } catch (error) {
    return rejected(reasonOf(error));
  }
  revalidatePath(`/account/requests/${reference}`);
  await notifyBusiness("Delivery confirmed", reference);
  return { status: "ok" };
}
