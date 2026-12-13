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

type ServiceName = { slug: string; name: string; door: number };

async function namesFor(admin: ReturnType<typeof createAdminClient>, rows: { slug: string; door: number; versionId: string }[]): Promise<ServiceName[]> {
  if (rows.length === 0) return [];
  const { data: texts } = await admin
    .from("service_translations")
    .select("service_version_id, labels")
    .eq("language", "en")
    .in("service_version_id", rows.map((r) => r.versionId));
  const names = new Map((texts ?? []).map((t) => [t.service_version_id as string, (t.labels as Record<string, string> | null)?.["service.name"]]));
  return rows.map((r) => ({ slug: r.slug, door: r.door, name: names.get(r.versionId) ?? r.slug })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The live services for the public pages, with their English names. Pass a door number to list one door only. */
export async function listLiveServices(door?: number): Promise<ServiceName[]> {
  const admin = createAdminClient();
  const { data: services } = await admin.from("available_services").select("slug, door, current_version_id");
  const rows = (services ?? [])
    .filter((s) => s.current_version_id && (door === undefined || s.door === door))
    .map((s) => ({ slug: s.slug as string, door: s.door as number, versionId: s.current_version_id as string }));
  return namesFor(admin, rows);
}

/**
 * Services of a door that are not live yet, for test accounts only (the caller decides that), so a draft can be reached
 * from its door during testing. Uses each service's newest version that is not retired.
 */
export async function listPreviewServices(door: number): Promise<ServiceName[]> {
  const admin = createAdminClient();
  const live = new Set((await listLiveServices(door)).map((s) => s.slug));
  const { data: services } = await admin.from("services").select("id, slug, door").eq("door", door);
  const candidates = (services ?? []).filter((s) => !live.has(s.slug as string));
  if (candidates.length === 0) return [];
  const { data: versions } = await admin
    .from("service_versions")
    .select("id, service_id, version_number")
    .in("service_id", candidates.map((c) => c.id as string))
    .in("status", ["draft", "in_review", "approved", "published"])
    .order("version_number", { ascending: false });
  const newest = new Map<string, string>();
  for (const v of versions ?? []) if (!newest.has(v.service_id as string)) newest.set(v.service_id as string, v.id as string);
  const rows = candidates.filter((c) => newest.has(c.id as string)).map((c) => ({ slug: c.slug as string, door: c.door as number, versionId: newest.get(c.id as string)! }));
  return namesFor(admin, rows);
}
