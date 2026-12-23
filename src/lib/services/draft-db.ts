import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

type Draft = {
  form_schema: unknown; pricing_rules: unknown; workflow: unknown;
  service_translations: { language: string; labels: Record<string, string>; scope_statement: string | null; instructions: Record<string, string> | null; messages: Record<string, string> | null }[];
};

/** A draft version with its English text, for the admin editor. Callers check the admin role first. */
export async function loadDraft(versionId: string) {
  const { data } = await createAdminClient()
    .from("service_versions")
    .select("form_schema, pricing_rules, workflow, service_translations(language, labels, scope_statement, messages, instructions)")
    .eq("id", versionId).eq("status", "draft").maybeSingle();
  const draft = data as unknown as Draft | null;
  const en = draft?.service_translations.find((t) => t.language === "en");
  return draft && en ? { ...draft, en } : null;
}
