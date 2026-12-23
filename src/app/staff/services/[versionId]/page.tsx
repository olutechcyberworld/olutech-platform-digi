import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/skeletons";
import { StaffShell } from "@/components/staff-shell";
import { loadDraft } from "@/lib/services/draft-db";
import { ADDABLE, choicesOf, kindOf } from "@/lib/services/draft-edit";
import { parseFormSchema, type FormField } from "@/lib/services/form-schema";
import { parsePricingRules } from "@/lib/services/pricing";
import { requireStaff } from "@/lib/staff/context";
import { saveChargesAction, saveDraftAction } from "../actions";

export const metadata: Metadata = { title: "Edit service", robots: { index: false } };
const MESSAGES: Record<string, string> = {
  saved: "Saved.",
  options: "A list needs 2 to 30 different choices, one per line, each up to 60 characters.",
  digits: "The number of digits must be from 1 to 40, or blank.",
  file: "An upload allows 1 to 5 files of 1 to 10 MB each.",
  duplicate: "There is already a question with that name.",
  section: "Give the new section a name that is not already used.",
  priced: "A question that sets a price cannot be removed or changed.",
  failed: "Not saved. A question that others depend on may have been removed or moved below them, or every question was removed.",
};

function Move({ value, text, name }: { value: string; text: string; name: string }) {
  return <button name="move" value={value} aria-label={name} title={name} className="btn btn-secondary btn-sm">{text}</button>;
}

function Badge({ text }: { text: string }) {
  return <span className="rounded-full border border-edge px-2 py-0.5 text-xs">{text}</span>;
}

function Settings({ id, typeName, field, choices }: { id: string; typeName: string; field: FormField; choices: string[] }) {
  const kind = kindOf(field);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="font-medium">Answer type
        <select name={typeName} defaultValue={kind} className="field">{ADDABLE.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
      </label>
      {(kind === "select" || kind === "multi_select") && (
        <label className="font-medium sm:col-span-2">Choices, one per line<textarea name={`options${id}`} rows={3} defaultValue={choices.join("\n")} className="field" /></label>
      )}
      {kind === "digits" && (
        <label className="font-medium">Exact number of digits<input name={`digits${id}`} inputMode="numeric" placeholder="Any" defaultValue={field.minLength === field.maxLength ? field.maxLength : ""} className="field" /></label>
      )}
      {kind === "file" && (
        <>
          <label className="font-medium">Most files<input name={`maxFiles${id}`} inputMode="numeric" defaultValue={field.maxFiles ?? 1} className="field" /></label>
          <label className="font-medium">Largest file (MB)<input name={`maxMb${id}`} inputMode="numeric" defaultValue={Math.round((field.maxBytes ?? 5242880) / 1048576)} className="field" /></label>
        </>
      )}
    </div>
  );
}

type Props = { params: Promise<{ versionId: string }>; searchParams: Promise<{ msg?: string }> };

async function Content({ params, searchParams }: Props) {
  const { staff } = await requireStaff();
  if (staff.role !== "admin") notFound();
  const { versionId } = await params;
  const { msg } = await searchParams;
  const draft = await loadDraft(versionId);
  if (!draft) notFound();
  const form = parseFormSchema(draft.form_schema);
  const rules = parsePricingRules(draft.pricing_rules);
  const hours = (draft.workflow as { stages: { expressHours?: number }[] }).stages.find((s) => s.expressHours)?.expressHours;
  const label = (k: string) => draft.en.labels[k] ?? k;
  const sectionOptions = form.sections.map((s) => <option key={s.key} value={s.key}>{label(`section.${s.key}`)}</option>);
  return (
    <>
    <form action={saveDraftAction} className="grid items-start gap-6 text-sm lg:grid-cols-[minmax(0,1fr)_16rem]">
      {/* Pressing Enter saves, instead of pressing the first button on a card. */}
      <button type="submit" className="sr-only" tabIndex={-1}>Save</button>
      <input type="hidden" name="versionId" value={versionId} />
      <div className="card sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 p-3 lg:col-span-2">
        <nav aria-label="Parts of this page" className="flex flex-wrap gap-4">
          <a href="#basics" className="link">1. Basic information</a>
          <a href="#form" className="link">2. Client form</a>
          <a href="#charges" className="link">3. Charges and express</a>
        </nav>
        <div className="flex gap-2">
          <Link href="/staff/services" className="btn btn-secondary btn-sm">Preview and publish</Link>
          <button className="btn btn-primary btn-sm">Save draft</button>
        </div>
      </div>
      {msg && <p role="status" className="notice lg:col-span-2">{MESSAGES[msg] ?? MESSAGES.failed}</p>}
      <div className="grid gap-6">
        <section id="basics" className="card grid scroll-mt-24 gap-3 p-4">
          <h2 className="section-title">Basic information</h2>
          <label className="font-medium">Service name<input name="name" defaultValue={label("service.name")} className="field" /></label>
          <label className="font-medium">What we do and what you do<textarea name="scope" required defaultValue={draft.en.scope_statement ?? ""} className="field" /></label>
          <label className="font-medium">Deletion notice<textarea name="notice" required defaultValue={draft.en.messages?.["notice.summary"] ?? ""} className="field" /></label>
        </section>
        <div id="form" className="grid scroll-mt-24 gap-3">
          {form.sections.map((s) => (
            <section key={`${s.key}-${s.fields.map((f) => f.key).join()}`} className="grid gap-3">
              <div className="card flex flex-wrap items-end gap-2 bg-wash p-3">
                <label className="grow font-semibold">Section<input name={`sectionName.${s.key}`} defaultValue={label(`section.${s.key}`)} className="field" /></label>
                <Move value={`section:up:${s.key}`} text="↑" name="Move section up" />
                <Move value={`section:down:${s.key}`} text="↓" name="Move section down" />
                <label className="flex min-h-11 items-center gap-2"><input type="checkbox" name={`removeSection.${s.key}`} /> Delete with its questions</label>
              </div>
              {s.fields.filter((f) => f.key !== "express").map((f) => (
                <details key={f.key} open={label(`field.${f.key}`).startsWith("New question")} className="card p-3">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                    <span className="grow font-semibold">{label(`field.${f.key}`)}</span>
                    <Badge text={ADDABLE.find(([k]) => k === kindOf(f))?.[1] ?? f.type} />
                    {f.required && <Badge text="Required" />}
                    {f.sensitive && <Badge text="Private" />}
                  </summary>
                  <div className="mt-3 grid gap-3 border-t border-line pt-3">
                    <label className="font-medium">Question<input name={`label.${f.key}`} defaultValue={label(`field.${f.key}`)} className="field" /></label>
                    <label className="font-medium">Help text<input name={`help.${f.key}`} placeholder="Optional" defaultValue={draft.en.instructions?.[`field.${f.key}`] ?? ""} className="field" /></label>
                    <Settings id={`.${f.key}`} typeName={`type.${f.key}`} field={f} choices={choicesOf(f, draft.en.labels)} />
                    <div className="flex flex-wrap items-center gap-4">
                      <label className="flex items-center gap-2"><input type="checkbox" name={`required.${f.key}`} defaultChecked={f.required} /> Required</label>
                      <label className="flex items-center gap-2"><input type="checkbox" name={`private.${f.key}`} defaultChecked={f.sensitive} /> Private (encrypted)</label>
                      <label className="flex items-center gap-2">Section <select name={`section.${f.key}`} defaultValue={s.key} className="field !mt-0 !w-auto">{sectionOptions}</select></label>
                      <span className="ml-auto flex gap-2">
                        <Move value={`field:up:${f.key}`} text="↑" name="Move up" />
                        <Move value={`field:down:${f.key}`} text="↓" name="Move down" />
                        <Move value={`delete:field:${f.key}`} text="Delete" name="Delete question" />
                      </span>
                    </div>
                  </div>
                </details>
              ))}
            </section>
          ))}
        </div>
      </div>
      <aside className="card grid gap-2 p-3 lg:sticky lg:top-20">
        <h2 className="font-semibold">Add to the form</h2>
        <p className="text-muted">Added at the end. Your other changes are saved too.</p>
        {[...ADDABLE, ["section", "New section"] as const].map(([v, n]) => (
          <button key={v} name="add" value={v} className="btn btn-secondary btn-sm justify-start">{n}</button>
        ))}
      </aside>
    </form>
    <form id="charges" action={saveChargesAction} className="card mt-6 grid max-w-2xl scroll-mt-24 gap-4 p-4 text-sm">
      <input type="hidden" name="versionId" value={versionId} />
      <h2 className="section-title">Charges and express</h2>
      <p className="text-muted">Amounts of existing charges are changed on the Services page.</p>
      {rules.lines.filter((l) => l.key !== "express").map((l) => (
        <div key={l.key} className="flex flex-wrap items-center gap-3">
          <input name={`charge.${l.key}`} aria-label={`Name of charge ${l.key}`} defaultValue={label(`price.${l.priceKey}`)} className="field grow" />
          {l.type === "fee" && <label><input type="checkbox" name={`drop.${l.key}`} /> Remove</label>}
        </div>
      ))}
      <label>New charge<input name="newCharge" className="field mt-1 w-full" /></label>
      <label>Its amount (₦)<input name="newAmount" inputMode="numeric" className="field mt-1 w-full" /></label>
      <label><input type="checkbox" name="express" defaultChecked={Boolean(hours)} /> Offer express</label>
      <label>Express fee (₦)<input name="expressFee" inputMode="numeric" className="field mt-1 w-full" placeholder={hours ? "Enter again to save" : ""} /></label>
      <label>Express delivery time (hours)<input name="expressHours" inputMode="numeric" defaultValue={hours ?? ""} className="field mt-1 w-full" /></label>
      <button className="btn btn-primary">Save charges</button>
    </form>
    </>
  );
}

export default function EditServicePage(props: Props) {
  return (
    <StaffShell signedIn>
      <h1 className="page-title mb-6">Edit service</h1>
      <Suspense fallback={<ListSkeleton />}>
        <Content {...props} />
      </Suspense>
    </StaffShell>
  );
}
