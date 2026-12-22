import "server-only";
import { getSensitiveCodec } from "@/lib/crypto/config";
import { createAdminClient } from "@/lib/supabase/admin";
import type { PriceTable } from "@/lib/services/pricing";
import { prepareServiceRequest, type Acknowledged } from "./prepare";
import { createSupabaseRequestDb } from "./supabase-db";

type Row = {
  id: string; service_version_id: string; is_test: boolean; status: string; assignee_id: string | null;
  price_lines: { price_key: string | null; unit_amount_minor: number; list_unit_amount_minor: number | null }[];
  ticket_answers: { field_key: string; is_sensitive: boolean; value: unknown }[];
};

/** The customer's own request, only while no staff member holds it. */
export async function loadEditable(reference: string, customerId: string) {
  const admin = createAdminClient();
  const { data } = await admin
    .from("tickets")
    .select("id, service_version_id, is_test, status, assignee_id, price_lines(price_key, unit_amount_minor, list_unit_amount_minor), ticket_answers(field_key, is_sensitive, value)")
    .eq("reference", reference)
    .eq("customer_id", customerId)
    .maybeSingle();
  const ticket = data as unknown as Row | null;
  if (!ticket || ticket.assignee_id || !["awaiting_payment", "in_progress"].includes(ticket.status)) return null;
  const db = createSupabaseRequestDb(admin);
  const version = await db.loadVersion(ticket.service_version_id);
  return version ? { admin, db, ticket, version } : null;
}

export async function updateRequest(reference: string, customerId: string, answers: Record<string, unknown>, acknowledged: Acknowledged) {
  const found = await loadEditable(reference, customerId);
  if (!found) return { status: "closed" as const };
  const { admin, db, ticket, version } = found;
  // The price agreed at submission holds, even if the service's price has changed since.
  const prices: PriceTable = await db.loadPrices(version.serviceId);
  for (const l of ticket.price_lines) {
    if (l.price_key) prices[l.price_key] = { offerMinor: l.unit_amount_minor, listMinor: l.list_unit_amount_minor ?? l.unit_amount_minor };
  }
  const prepared = await prepareServiceRequest({
    ticketId: ticket.id, customerId, language: "en", isTest: ticket.is_test, submissionToken: "edit-request",
    version, rawAnswers: answers, acknowledged, prices, codec: getSensitiveCodec(),
  });
  if (!prepared.ok) return { status: "invalid" as const, errors: prepared.errors };
  const { error } = await admin.rpc("update_service_request", {
    p_ticket_id: ticket.id,
    p_customer_id: customerId,
    p_total_minor: prepared.quote.totalMinor,
    p_plain_answers: prepared.args.p_plain_answers,
    p_sensitive_answers: prepared.args.p_sensitive_answers,
  });
  if (!error) return { status: "ok" as const };
  return { status: error.message.includes("price_changed") ? ("price" as const) : ("closed" as const) };
}
