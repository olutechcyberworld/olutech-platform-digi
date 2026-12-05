import "server-only";
import { createSupabaseRequestDb } from "@/lib/requests/supabase-db";
import type { RequestVersion } from "@/lib/requests/prepare";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseFormSchema, type FormSchema } from "./form-schema";
import { parsePricingRules, type PriceTable, type PricingRules } from "./pricing";

export type ServiceView = {
  slug: string;
  version: RequestVersion;
  form: FormSchema;
  rules: PricingRules;
  prices: PriceTable;
  /** False when a test account is previewing a service that is not open to customers. */
  live: boolean;
};

const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;

/**
 * Finds a service for a viewer. Everyone gets live services. Only test accounts get a service that is not live yet, so a
 * draft can be tried end to end before anyone else can see it. Server code only: it reads with the admin client.
 */
export async function loadService(slug: string, opts: { preview: boolean }): Promise<ServiceView | null> {
  if (!SLUG.test(slug)) return null;
  const admin = createAdminClient();

  const live = await admin.from("available_services").select("id, current_version_id").eq("slug", slug).maybeSingle();
  let versionId: string | null = (live.data?.current_version_id as string | null | undefined) ?? null;
  const isLive = versionId !== null;

  if (!versionId && opts.preview) {
    const service = await admin.from("services").select("id").eq("slug", slug).maybeSingle();
    if (service.data) {
      const latest = await admin
        .from("service_versions")
        .select("id")
        .eq("service_id", service.data.id as string)
        .in("status", ["draft", "in_review", "approved", "published"])
        .order("version_number", { ascending: false })
        .limit(1)
        .maybeSingle();
      versionId = (latest.data?.id as string | undefined) ?? null;
    }
  }
  if (!versionId) return null;

  const db = createSupabaseRequestDb(admin);
  const version = await db.loadVersion(versionId);
  if (!version) return null;
  return {
    slug,
    version,
    form: parseFormSchema(version.formSchema),
    rules: parsePricingRules(version.pricingRules),
    prices: await db.loadPrices(version.serviceId),
    live: isLive,
  };
}

/** The live services for the public directory, with their English names. */
export async function listLiveServices(): Promise<{ slug: string; name: string }[]> {
  const admin = createAdminClient();
  const { data: services } = await admin.from("available_services").select("slug, current_version_id");
  const rows = (services ?? []).filter((s) => s.current_version_id) as { slug: string; current_version_id: string }[];
  if (rows.length === 0) return [];
  const { data: texts } = await admin
    .from("service_translations")
    .select("service_version_id, labels")
    .eq("language", "en")
    .in("service_version_id", rows.map((r) => r.current_version_id));
  const names = new Map((texts ?? []).map((t) => [t.service_version_id as string, (t.labels as Record<string, string> | null)?.["service.name"]]));
  return rows.map((r) => ({ slug: r.slug, name: names.get(r.current_version_id) ?? r.slug })).sort((a, b) => a.name.localeCompare(b.name));
}
