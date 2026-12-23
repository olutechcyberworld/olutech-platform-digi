"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { loadDraft } from "@/lib/services/draft-db";
import { newService } from "@/lib/services/new-service";
import { editCharges } from "@/lib/services/charges-edit";
import { editDraft } from "@/lib/services/draft-edit";
import { parseFormSchema } from "@/lib/services/form-schema";
import { parsePricingRules, pricingProblems } from "@/lib/services/pricing";
import { requireStaff } from "@/lib/staff/context";

// The database refuses anyone who is not an admin signed in with two-step verification.

const done = (message: string): never => {
  revalidatePath("/staff/services");
  redirect(`/staff/services?msg=${message}`);
};

export async function setPriceAction(formData: FormData): Promise<void> {
  const { supabase } = await requireStaff();
  const naira = String(formData.get("naira") ?? "").trim();
  if (!/^\d{1,7}$/.test(naira)) done("bad_amount");
  const { error } = await supabase.rpc("admin_set_price", {
    p_service_id: String(formData.get("serviceId")), p_price_key: String(formData.get("priceKey")), p_amount_minor: Number(naira) * 100,
  });
  done(error ? "failed" : "price_saved");
}

export async function publishAction(formData: FormData): Promise<void> {
  const { supabase } = await requireStaff();
  if (formData.get("checked") !== "on") done("tick_first");
  const { error } = await supabase.rpc("admin_publish_service", { p_version_id: String(formData.get("versionId")) });
  done(error ? "failed" : "published");
}

export async function newVersionAction(formData: FormData): Promise<void> {
  const { supabase } = await requireStaff();
  const { data, error } = await supabase.rpc("admin_new_version", { p_version_id: String(formData.get("versionId")) });
  if (error) done("failed");
  redirect(`/staff/services/${data as string}`);
}

export async function copyServiceAction(formData: FormData): Promise<void> {
  const { supabase } = await requireStaff();
  const name = String(formData.get("name") ?? "").trim();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const { data, error } = await supabase.rpc("admin_copy_service", { p_version_id: String(formData.get("versionId")), p_slug: slug, p_name: name });
  if (error) done("failed");
  redirect(`/staff/services/${data as string}`);
}

export async function saveDraftAction(formData: FormData): Promise<void> {
  const { supabase } = await requireStaff();
  const id = String(formData.get("versionId"));
  const found = await loadDraft(id);
  if (!found) done("failed");
  let msg = "failed";
  try {
    const en = found!.en;
    const next = editDraft(parseFormSchema(found!.form_schema), en.labels, formData, en.instructions ?? {});
    if (pricingProblems(parsePricingRules(found!.pricing_rules), next.form).length > 0) msg = "priced";
    else {
      const { error } = await supabase.rpc("admin_save_draft", {
        p_version_id: id, p_form: next.form, p_labels: next.labels, p_instructions: next.instructions,
        p_scope: String(formData.get("scope") ?? "").trim(), p_notice: String(formData.get("notice") ?? "").trim(),
      });
      if (!error) msg = "saved";
    }
  } catch (e) {
    if (e instanceof Error && ["options", "digits", "file", "duplicate", "section"].includes(e.message)) msg = e.message;
  }
  revalidatePath("/staff/services");
  redirect(`/staff/services/${encodeURIComponent(id)}?msg=${msg}`);
}

export async function saveChargesAction(formData: FormData): Promise<void> {
  const { supabase } = await requireStaff();
  const id = String(formData.get("versionId"));
  const found = await loadDraft(id);
  if (!found) done("failed");
  let ok = false;
  try {
    const next = editCharges(
      { form: parseFormSchema(found!.form_schema), rules: parsePricingRules(found!.pricing_rules), workflow: found!.workflow, labels: found!.en.labels },
      formData,
    );
    const { error } = await supabase.rpc("admin_save_charges", {
      p_version_id: id, p_form: next.form, p_rules: next.rules, p_workflow: next.workflow, p_labels: next.labels, p_prices: next.prices,
    });
    ok = !error;
  } catch {
    ok = false;
  }
  revalidatePath("/staff/services");
  redirect(`/staff/services/${encodeURIComponent(id)}?msg=${ok ? "saved" : "failed"}`);
}

export async function createServiceAction(formData: FormData): Promise<void> {
  const { supabase } = await requireStaff();
  const text = (k: string) => String(formData.get(k) ?? "").trim();
  let args: ReturnType<typeof newService> | null = null;
  try {
    args = newService(text("name"), text("category"), text("naira"));
  } catch {
    args = null;
  }
  if (!args) done("new_invalid");
  const { data, error } = await supabase.rpc("admin_create_service", args!);
  if (error) done("failed");
  redirect(`/staff/services/${data as string}`);
}

export async function serviceStatusAction(formData: FormData): Promise<void> {
  const { supabase } = await requireStaff();
  const action = String(formData.get("action"));
  if (action === "remove" && formData.get("sure") !== "on") done("tick_remove");
  const { error } = await supabase.rpc("admin_set_service_status", { p_service_id: String(formData.get("serviceId")), p_action: action });
  done(error ? "failed" : "status_saved");
}

export async function categoryAction(formData: FormData): Promise<void> {
  const { supabase } = await requireStaff();
  const id = String(formData.get("categoryId") ?? "") || null;
  const serviceId = String(formData.get("serviceId") ?? "");
  const { error } = serviceId
    ? await supabase.rpc("admin_set_category", { p_service_id: serviceId, p_category_id: id })
    : formData.get("intent") === "delete"
      ? await supabase.rpc("admin_delete_category", { p_category_id: id })
      : await supabase.rpc("admin_save_category", { p_category_id: id, p_name: String(formData.get("name") ?? "") });
  done(error ? "category_failed" : "status_saved");
}
