import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Locale } from "@/lib/i18n";
import type { PriceTable } from "@/lib/services/pricing";
import { blockFromRow, type TranslationSet } from "@/lib/services/translations";
import type { CreateRequestArgs, RequestVersion } from "./prepare";
import { REJECT_CODES, RequestRejectedError, type CreatedRequest, type RequestDb } from "./submit";

const textMap = z.record(z.string(), z.string());
const versionRow = z.object({
  id: z.string(),
  version_number: z.number().int(),
  service_id: z.string(),
  form_schema: z.unknown(),
  pricing_rules: z.unknown(),
  services: z.object({ slug: z.string() }),
  service_translations: z.array(
    z.object({
      language: z.enum(["en", "yo", "ha", "pcm"]),
      labels: textMap.nullable(),
      instructions: textMap.nullable(),
      messages: textMap.nullable(),
      consent_text: z.string().nullable(),
      scope_statement: z.string().nullable(),
    }),
  ),
});
const priceRow = z.object({ price_key: z.string(), list_price_minor: z.number(), offer_price_minor: z.number() });
const createdRow = z.object({
  out_ticket_id: z.string(),
  out_reference: z.string(),
  out_payment_id: z.string(),
  out_payment_reference: z.string(),
  out_amount_minor: z.number(),
  out_currency: z.string(),
  out_expires_at: z.string(),
  out_created: z.boolean(),
});

/** Maps a database error to a rejection code. Anything unrecognised becomes a generic error, so server text never reaches a customer. */
export function rejectionFromMessage(message: string): RequestRejectedError | null {
  const code = /create_service_request: ([a-z_]+)/.exec(message)?.[1];
  return code && (REJECT_CODES as readonly string[]).includes(code) ? new RequestRejectedError(code as (typeof REJECT_CODES)[number]) : null;
}

/** Server code only: pass the admin client. Prices come from `current_prices_all`, which also covers services not yet live (amendment A11). */
export function createSupabaseRequestDb(client: SupabaseClient): RequestDb {
  return {
    async loadVersion(versionId) {
      const { data, error } = await client
        .from("service_versions")
        .select("id, version_number, service_id, form_schema, pricing_rules, services!service_versions_service_id_fkey!inner(slug), service_translations(language, labels, instructions, messages, consent_text, scope_statement)")
        .eq("id", versionId)
        .maybeSingle();
      if (error) throw new Error("Could not load the service version.");
      if (!data) return null;
      const row = versionRow.parse(data);
      const translations: TranslationSet = {};
      for (const t of row.service_translations) translations[t.language as Locale] = blockFromRow(t);
      const version: RequestVersion = {
        id: row.id,
        versionNumber: row.version_number,
        serviceId: row.service_id,
        serviceSlug: row.services.slug,
        formSchema: row.form_schema,
        pricingRules: row.pricing_rules,
        translations,
      };
      return version;
    },

    async loadPrices(serviceId) {
      const { data, error } = await client.from("current_prices_all").select("price_key, list_price_minor, offer_price_minor").eq("service_id", serviceId);
      if (error) throw new Error("Could not load prices.");
      const table: PriceTable = {};
      for (const raw of data ?? []) {
        const row = priceRow.parse(raw);
        if (!Number.isSafeInteger(row.list_price_minor) || !Number.isSafeInteger(row.offer_price_minor)) throw new Error("A price is too large to handle safely.");
        table[row.price_key] = { offerMinor: row.offer_price_minor, listMinor: row.list_price_minor };
      }
      return table;
    },

    async createRequest(args: CreateRequestArgs): Promise<CreatedRequest> {
      const { data, error } = await client.rpc("create_service_request", args);
      if (error) throw rejectionFromMessage(error.message) ?? new Error("The request could not be saved.");
      const row = createdRow.parse(Array.isArray(data) ? data[0] : data);
      return {
        ticketId: row.out_ticket_id,
        reference: row.out_reference,
        paymentId: row.out_payment_id,
        paymentReference: row.out_payment_reference,
        amountMinor: row.out_amount_minor,
        currency: row.out_currency,
        expiresAt: row.out_expires_at,
        created: row.out_created,
      };
    },
  };
}
