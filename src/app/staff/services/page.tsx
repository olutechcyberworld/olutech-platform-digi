import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/skeletons";
import { StaffShell } from "@/components/staff-shell";
import { requireStaff } from "@/lib/staff/context";
import { createAdminClient } from "@/lib/supabase/admin";
import Link from "next/link";
import { categoryAction, copyServiceAction, createServiceAction, serviceStatusAction, newVersionAction, publishAction, setPriceAction } from "./actions";

export const metadata: Metadata = { title: "Services", robots: { index: false } };

const messages: Record<string, string> = {
  price_saved: "Price saved. It applies to new requests only.",
  published: "Published. Customers can now see and request this service.",
  tick_first: "Tick the box to confirm you have checked the preview.",
  bad_amount: "Enter the price in whole naira, figures only.",
  failed: "That could not be saved.",
  new_invalid: "Give the service a name and a price in whole naira.",
  tick_remove: "Tick the box to confirm removal.",
  status_saved: "Done.",
  category_failed: "Not saved. A category name must be new, and a category that holds services cannot be deleted.",
};

type Query = { msg?: string; q?: string; status?: string };
const STATUS: Record<string, string> = { active: "Active", paused: "Unavailable", draft: "Draft", retired: "Removed" };

type Service = {
  id: string; slug: string; status: string; service_categories: { labels: Record<string, string> } | null;
  service_versions: {
    id: string; version_number: number; status: string; grace_days: number;
    pricing_rules: { lines: { priceKey: string; when?: unknown }[] };
    workflow: { stages: { expressHours?: number }[] };
    form_schema: { sections?: { key: string; fields: { key: string; type: string; required?: boolean }[] }[] };
    service_translations: { language: string; labels: Record<string, string>; scope_statement: string | null }[];
  }[];
  prices: { price_key: string; list_price_minor: number; effective_from: string; created_at: string }[];
};

async function Content({ searchParams }: { searchParams: Promise<Query> }) {
  const { staff } = await requireStaff();
  if (staff.role !== "admin") notFound();
  const { msg, q = "", status = "" } = await searchParams;
  const { data, error } = await createAdminClient()
    .from("services")
    .select("id, slug, status, service_categories(labels), service_versions!service_versions_service_id_fkey(id, version_number, status, grace_days, pricing_rules, workflow, form_schema, service_translations(language, labels, scope_statement)), prices(price_key, list_price_minor, effective_from, created_at)")
    .order("slug");
  if (error) console.error("services list not loaded:", error.code, error.message); // schema errors only, no customer data
  if (error) return <p role="alert" className="notice">The services could not be loaded.</p>;
  const { data: rows } = await createAdminClient().from("service_categories").select("id, slug, labels").order("sort_order");
  const categories = (rows ?? []) as { id: string; slug: string; labels: { en: string } }[];
  const all = (data as unknown as Service[]).map((s) => {
    const version = [...s.service_versions].sort((a, b) => b.version_number - a.version_number)[0];
    const en = version?.service_translations.find((t) => t.language === "en");
    return { s, version, en, name: en?.labels["service.name"] ?? s.slug };
  });
  const shown = all.filter(({ s, name }) => (status ? s.status === status : s.status !== "retired") && `${name} ${s.slug}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      {msg && messages[msg] && <p role="status" className="notice mb-6">{messages[msg]}</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {([["Total", ""], ...Object.entries(STATUS)] as [string, string][]).map(([a, b]) => {
          const [title, value] = a === "Total" ? ["All services", ""] : [b, a];
          return (
            <Link key={title} href={value ? `/staff/services?status=${value}` : "/staff/services"} className="card p-3">
              <span className="text-sm text-muted">{title}</span>
              <span className="block text-2xl font-semibold">{all.filter((x) => !value || x.s.status === value).length}</span>
            </Link>
          );
        })}
      </div>
      <form className="card mt-4 flex flex-wrap items-end gap-3 p-3 text-sm">
        <label className="grow font-medium">Search<input name="q" defaultValue={q} placeholder="Service name" className="field" /></label>
        <label className="font-medium">Status
          <select name="status" defaultValue={status} className="field"><option value="">All but removed</option>{Object.entries(STATUS).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
        </label>
        <button className="btn btn-secondary">Filter</button>
      </form>
      <details className="mt-4">
        <summary className="btn btn-primary">+ Add new service</summary>
      <form action={createServiceAction} className="card mt-3 p-4 grid max-w-2xl gap-3 text-sm">
        <h2 className="section-title">Add a new service</h2>
        <label>Name<input name="name" required maxLength={120} className="field" /></label>
        <label>Category<select name="category" className="field">{categories.map((c) => <option key={c.id} value={c.slug}>{c.labels.en}</option>)}</select></label>
        <label>Price (₦)<input name="naira" required inputMode="numeric" className="field" /></label>
        <button className="btn btn-primary btn-sm justify-self-start">Create and add questions</button>
      </form>
      </details>
      <details className="mt-3">
        <summary className="btn btn-secondary">Manage categories</summary>
        <div className="card mt-3 grid max-w-2xl gap-3 p-4 text-sm">
          {categories.map((c) => (
            <form key={c.id} action={categoryAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="categoryId" value={c.id} />
              <input name="name" aria-label={`Name of ${c.labels.en}`} defaultValue={c.labels.en} maxLength={60} required className="field !w-auto grow" />
              <button className="btn btn-secondary btn-sm">Rename</button>
              <button name="intent" value="delete" className="btn btn-secondary btn-sm">Delete</button>
            </form>
          ))}
          <form action={categoryAction} className="flex flex-wrap items-end gap-2 border-t border-line pt-3">
            <label className="grow font-medium">New category<input name="name" maxLength={60} required className="field" /></label>
            <button className="btn btn-primary">Add category</button>
          </form>
        </div>
      </details>
      {shown.length === 0 && <p className="notice mt-4">No service matches. <Link href="/staff/services" className="link">Clear the filter</Link></p>}
      <ul className="mt-4 grid gap-2">
        {shown.map(({ s, version, en, name }) => {
          const label = (key: string) => en?.labels[key] ?? key;
        const current = new Map<string, number>();
        for (const p of [...s.prices].sort((a, b) => (a.effective_from + a.created_at).localeCompare(b.effective_from + b.created_at))) {
          current.set(p.price_key, p.list_price_minor);
        }
          const price = version?.pricing_rules.lines.filter((l) => !l.when).reduce((a, l) => a + (current.get(l.priceKey) ?? 0), 0) ?? 0;
          const express = version?.workflow.stages.find((x) => x.expressHours)?.expressHours;
          const money = (kobo: number) => `₦${(kobo / 100).toLocaleString("en-NG")}`;
          return (
            <li key={s.id} className="card">
              <details>
                <summary className="grid cursor-pointer items-center gap-2 p-3 text-sm sm:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr_auto_auto]">
                  <span><span className="block font-semibold">{name}</span><span className="text-muted">{s.slug}</span></span>
                  <span>{s.service_categories?.labels.en}</span>
                  <span className="font-semibold">{money(price)}</span>
                  <span>{express ? `24h, or ${express}h for +${money(current.get("express") ?? 0)}` : "24h"}</span>
                  <span className={`rounded-full border border-edge px-2 py-0.5 text-xs ${s.status === "active" ? "bg-mint" : ""}`}>{STATUS[s.status] ?? s.status}</span>
                  <span className="link">Manage</span>
                </summary>
                <div className="border-t border-line p-4">
                  <form action={categoryAction} className="mb-3 flex flex-wrap items-end gap-2 text-sm">
                    <input type="hidden" name="serviceId" value={s.id} />
                    <label className="font-medium">Category
                      <select name="categoryId" defaultValue={categories.find((c) => c.labels.en === s.service_categories?.labels.en)?.id} className="field">
                        {categories.map((c) => <option key={c.id} value={c.id}>{c.labels.en}</option>)}
                      </select>
                    </label>
                    <button className="btn btn-secondary btn-sm">Move</button>
                  </form>
                  <p className="text-sm text-muted">Version {version?.version_number} is {version?.status}. Files kept {version?.grace_days} days.</p>
            <form action={serviceStatusAction} className="mt-2 flex flex-wrap items-center gap-3 text-sm">
              <input type="hidden" name="serviceId" value={s.id} />
              {s.status === "active" && <button name="action" value="unavailable" className="btn btn-secondary btn-sm">Mark unavailable</button>}
              {(s.status === "paused" || s.status === "retired") && <button name="action" value="restore" className="btn btn-secondary btn-sm">Make available again</button>}
              {s.status !== "retired" && (
                <>
                  <button name="action" value="remove" className="btn btn-secondary btn-sm">Remove</button>
                  <label className="flex items-center gap-2"><input type="checkbox" name="sure" /> Yes, remove it</label>
                </>
              )}
            </form>
            {[...current].map(([key, amount]) => (
              <form key={key} action={setPriceAction} className="mt-3 flex flex-wrap items-end gap-3">
                <input type="hidden" name="serviceId" value={s.id} />
                <input type="hidden" name="priceKey" value={key} />
                <label className="grow text-sm">{label(`price.${key}`)} (₦)
                  <input name="naira" inputMode="numeric" defaultValue={amount / 100} className="field mt-1 w-full" />
                </label>
                <button className="btn btn-secondary btn-sm">Save price</button>
              </form>
            ))}
            {version && (
              <details className="mt-4">
                <summary className="link">Preview what the customer fills in</summary>
                <p className="mt-3 text-sm">{en?.scope_statement}</p>
                {version.form_schema.sections?.map((sec) => (
                  <div key={sec.key} className="mt-3 text-sm">
                    <h3 className="font-semibold">{label(`section.${sec.key}`)}</h3>
                    {sec.fields.map((f) => <p key={f.key} className="text-muted">{label(`field.${f.key}`)} ({f.type}{f.required ? ", required" : ""})</p>)}
                  </div>
                ))}
                <p className="mt-3 text-sm font-semibold">Total before optional charges: ₦{(version.pricing_rules.lines.filter((l) => !l.when).reduce((a, l) => a + (current.get(l.priceKey) ?? 0), 0) / 100).toLocaleString("en-NG")}.</p>
              </details>
            )}
            {version && (
              <div className="mt-4 flex flex-wrap items-end gap-3 text-sm">
                {version.status === "draft" ? (
                  <Link href={`/staff/services/${version.id}`} className="btn btn-secondary btn-sm">Edit form and wording</Link>
                ) : (
                  <form action={newVersionAction}>
                    <input type="hidden" name="versionId" value={version.id} />
                    <button className="btn btn-secondary btn-sm">Edit as a new version</button>
                  </form>
                )}
                <form action={copyServiceAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="versionId" value={version.id} />
                  <label>New service based on this one<input name="name" required placeholder="Name" className="field mt-1" /></label>
                  <button className="btn btn-secondary btn-sm">Create</button>
                </form>
              </div>
            )}
            {version?.status === "draft" && (
              <form action={publishAction} className="mt-4 flex flex-wrap items-center gap-3 text-sm">
                <input type="hidden" name="versionId" value={version.id} />
                <label className="flex items-center gap-2"><input type="checkbox" name="checked" /> I have checked the preview and prices</label>
                <button className="btn btn-primary btn-sm">Publish</button>
              </form>
            )}
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export default function ServicesAdminPage({ searchParams }: { searchParams: Promise<Query> }) {
  return (
    <StaffShell signedIn>
      <h1 className="page-title mb-6">Service templates</h1>
      <Suspense fallback={<ListSkeleton />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </StaffShell>
  );
}
