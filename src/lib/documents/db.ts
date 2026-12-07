import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { staffErrorKey } from "@/lib/staff/messages";
import { StaffDbError } from "@/lib/staff/payments-db";

// ---------------------------------------------------------------------------
// Customer side. Server code only: pass the admin client, and a customer id that came from the verified session.
// ---------------------------------------------------------------------------

/** Reasons the customer-facing database functions can give. Anything else is an unexpected failure. */
export const CUSTOMER_REASONS = [
  "customer_not_found", "ticket_not_found", "uploads_closed", "unknown_field", "type_not_allowed", "empty_file", "too_large",
  "invalid_filename", "invalid_checksum", "invalid_path", "too_many_files", "document_not_found", "invalid_note", "not_delivered", "revisions_used_up",
] as const;
export type CustomerReason = (typeof CUSTOMER_REASONS)[number];

export class CustomerActionRejected extends Error {
  constructor(readonly reason: CustomerReason) {
    super(`rejected: ${reason}`);
    this.name = "CustomerActionRejected";
  }
}

export function customerReasonFromMessage(message: string): CustomerReason | null {
  const reason = /(?:register_upload|remove_upload|request_revision|confirm_delivery): ([a-z_]+)/.exec(message)?.[1];
  return reason && (CUSTOMER_REASONS as readonly string[]).includes(reason) ? (reason as CustomerReason) : null;
}

function customerFail(fn: string, error: { message: string; code?: string }): never {
  const reason = customerReasonFromMessage(error.message);
  // Only the error code is logged: a database message can quote a row that holds a customer's file name or note.
  if (!reason) console.error(`${fn} failed`, { code: error.code });
  throw reason ? new CustomerActionRejected(reason) : new Error(`${fn} failed.`);
}

export async function registerUpload(
  admin: SupabaseClient,
  a: { customerId: string; ticketReference: string; fieldKey: string; path: string; filename: string; mime: string; sizeBytes: number; checksum: string },
): Promise<string> {
  const { data, error } = await admin.rpc("register_upload", {
    p_customer_id: a.customerId, p_ticket_reference: a.ticketReference, p_field_key: a.fieldKey, p_storage_path: a.path,
    p_filename: a.filename, p_mime: a.mime, p_size_bytes: a.sizeBytes, p_checksum: a.checksum,
  });
  if (error) customerFail("register_upload", error);
  return z.string().uuid().parse(data);
}

/** Returns the storage path, so the caller can delete the file itself. */
export async function removeUpload(admin: SupabaseClient, a: { customerId: string; documentId: string }): Promise<string> {
  const { data, error } = await admin.rpc("remove_upload", { p_customer_id: a.customerId, p_document_id: a.documentId });
  if (error) customerFail("remove_upload", error);
  return z.string().parse(data);
}

/** Returns how many revisions are left. */
export async function requestRevision(admin: SupabaseClient, a: { customerId: string; ticketReference: string; note: string }): Promise<number> {
  const { data, error } = await admin.rpc("request_revision", { p_customer_id: a.customerId, p_ticket_reference: a.ticketReference, p_note: a.note });
  if (error) customerFail("request_revision", error);
  return z.number().int().parse(data);
}

/** Returns when the files will be deleted. */
export async function confirmDelivery(admin: SupabaseClient, a: { customerId: string; ticketReference: string }): Promise<string> {
  const { data, error } = await admin.rpc("confirm_delivery", { p_customer_id: a.customerId, p_ticket_reference: a.ticketReference });
  if (error) customerFail("confirm_delivery", error);
  return z.string().parse(data);
}

export async function revisionsAllowed(admin: SupabaseClient, ticketId: string): Promise<number> {
  const { data, error } = await admin.rpc("revisions_allowed", { p_ticket_id: ticketId });
  if (error) customerFail("revisions_allowed", error);
  return z.number().int().parse(data);
}

// ---------------------------------------------------------------------------
// Staff side. Pass the signed-in staff member's own client, so the database sees who is calling.
// ---------------------------------------------------------------------------

const id = z.string().uuid();
const ts = z.string();

const queueRow = z.object({
  ticket_reference: z.string(), is_test: z.boolean(), status: z.string(), stage: z.string().nullable(), service_slug: z.string(),
  assignee_id: id.nullable(), assignee_name: z.string().nullable(), created_at: ts, paid_at: ts.nullable(), delivered_at: ts.nullable(),
  purge_due_at: ts.nullable(), revisions_used: z.number().int(), revisions_allowed: z.number().int(), uploads: z.number().int(), deliverables: z.number().int(),
});
const detail = z.object({
  ticket: z.object({
    id, reference: z.string(), status: z.string(), stage: z.string().nullable(), is_test: z.boolean(), service_slug: z.string(), assignee_id: id.nullable(),
    language: z.string(), created_at: ts, delivered_at: ts.nullable(), purge_due_at: ts.nullable(), revisions_used: z.number().int(),
    revisions_allowed: z.number().int(), paid_at: ts.nullable(), version_id: id,
  }),
  answers: z.record(z.string(), z.unknown()),
  sensitive_fields: z.array(z.string()),
  documents: z.array(z.object({
    id, kind: z.enum(["upload", "deliverable"]), field_key: z.string().nullable(), filename: z.string().nullable(), mime: z.string().nullable(),
    size_bytes: z.number().nullable(), created_at: ts,
  })),
  events: z.array(z.object({ type: z.string(), actor: z.string(), at: ts, payload: z.record(z.string(), z.unknown()) })),
});
const taskRow = z.object({
  task_id: id, ticket_reference: z.string(), is_test: z.boolean(), due_at: ts, assigned_staff_id: id.nullable(), assigned_name: z.string().nullable(), overdue: z.boolean(),
});
const beginRow = z.object({
  out_delivery_id: id, out_customer_email: z.string(), out_language: z.string(), out_ticket_reference: z.string(), out_grace_days: z.number().int(),
  out_documents: z.array(z.object({ id, path: z.string(), filename: z.string(), mime: z.string(), size_bytes: z.number(), checksum: z.string() })),
});

export type WorkRow = z.infer<typeof queueRow>;
export type TicketDetail = z.infer<typeof detail>;
export type DeletionTask = z.infer<typeof taskRow>;
export type BegunDelivery = {
  deliveryId: string; customerEmail: string; language: string; ticketReference: string; graceDays: number;
  documents: { id: string; path: string; filename: string; mime: string; sizeBytes: number; checksum: string }[];
};

function staffFail(error: { message: string; code?: string }): never {
  const key = staffErrorKey(error.message);
  if (!key) console.error("staff workflow call failed", { code: error.code });
  throw new StaffDbError(key);
}

export async function loadWorkQueue(staff: SupabaseClient): Promise<WorkRow[]> {
  const { data, error } = await staff.rpc("staff_work_queue");
  if (error) staffFail(error);
  return z.array(queueRow).parse(data ?? []);
}

export async function loadTicketDetail(staff: SupabaseClient, reference: string): Promise<TicketDetail> {
  const { data, error } = await staff.rpc("staff_ticket_detail", { p_reference: reference });
  if (error) staffFail(error);
  return detail.parse(data);
}

export async function registerDeliverable(
  staff: SupabaseClient,
  a: { ticketId: string; path: string; filename: string; mime: string; sizeBytes: number; checksum: string },
): Promise<string> {
  const { data, error } = await staff.rpc("register_deliverable", {
    p_ticket_id: a.ticketId, p_storage_path: a.path, p_filename: a.filename, p_mime: a.mime, p_size_bytes: a.sizeBytes, p_checksum: a.checksum,
  });
  if (error) staffFail(error);
  return id.parse(data);
}

export async function removeDeliverable(staff: SupabaseClient, documentId: string): Promise<string> {
  const { data, error } = await staff.rpc("remove_deliverable", { p_document_id: documentId });
  if (error) staffFail(error);
  return z.string().parse(data);
}

/** The database audits the download before it returns the path. */
export async function authorizeDownload(staff: SupabaseClient, documentId: string): Promise<{ path: string; filename: string; mime: string }> {
  const { data, error } = await staff.rpc("authorize_file_download", { p_document_id: documentId });
  if (error) staffFail(error);
  const row = z.object({ out_storage_path: z.string(), out_filename: z.string(), out_mime: z.string() }).parse(Array.isArray(data) ? data[0] : data);
  return { path: row.out_storage_path, filename: row.out_filename, mime: row.out_mime };
}

export async function beginDelivery(staff: SupabaseClient, ticketId: string): Promise<BegunDelivery> {
  const { data, error } = await staff.rpc("begin_delivery", { p_ticket_id: ticketId });
  if (error) staffFail(error);
  const r = beginRow.parse(Array.isArray(data) ? data[0] : data);
  return {
    deliveryId: r.out_delivery_id, customerEmail: r.out_customer_email, language: r.out_language, ticketReference: r.out_ticket_reference, graceDays: r.out_grace_days,
    documents: r.out_documents.map((d) => ({ id: d.id, path: d.path, filename: d.filename, mime: d.mime, sizeBytes: d.size_bytes, checksum: d.checksum })),
  };
}

/** Server layer only: pass the admin client. A ticket is marked delivered only through this, after a recorded send. */
export async function finishDelivery(
  admin: SupabaseClient,
  a: { deliveryId: string; staffId: string; ok: boolean; providerMessageId?: string; error?: string },
): Promise<string | null> {
  const { data, error } = await admin.rpc("finish_delivery", {
    p_delivery_id: a.deliveryId, p_staff_id: a.staffId, p_ok: a.ok, p_provider_message_id: a.providerMessageId ?? null, p_error: a.error ?? null,
  });
  if (error) staffFail(error);
  return data === null || data === undefined ? null : z.string().parse(data);
}

export async function loadDeletionTasks(staff: SupabaseClient): Promise<DeletionTask[]> {
  const { data, error } = await staff.rpc("staff_deletion_tasks");
  if (error) staffFail(error);
  return z.array(taskRow).parse(data ?? []);
}

export async function attestDeletion(staff: SupabaseClient, taskId: string, notes: string | null): Promise<void> {
  const { error } = await staff.rpc("attest_deletion", { p_task_id: taskId, p_notes: notes });
  if (error) staffFail(error);
}
