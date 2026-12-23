import { parseFormSchema, type FieldType, type FormField, type FormSchema, type FormSection } from "./form-schema";

export type Kind = FieldType | "digits";
export const ADDABLE: [Kind, string][] = [
  ["text", "Short answer"], ["long_text", "Long answer"], ["digits", "Numbers only (kept as typed, e.g. NIN)"], ["number", "Whole number"],
  ["email", "Email address"], ["phone", "Phone number"], ["date", "Date"], ["checkbox", "Yes or no"],
  ["select", "Choose one from a list"], ["multi_select", "Choose several from a list"], ["file", "File upload (PDF or photo)"],
];

export const kindOf = (f: FormField): Kind => (f.digits ? "digits" : f.type);
export const choicesOf = (f: FormField, labels: Record<string, string>) =>
  (f.options ?? []).map((o) => (f.optionLabels === "literal" ? o : (labels[`option.${f.key}.${o}`] ?? o)));

const isList = (k: Kind) => k === "select" || k === "multi_select";
const slugify = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 50);

function swap<T>(list: T[], i: number, by: number) {
  const j = i + by;
  if (i >= 0 && j >= 0 && j < list.length) [list[i], list[j]] = [list[j]!, list[i]!];
}

/**
 * Applies the whole editor to a draft: wording, help text, answer types, choices, order, sections and one new question.
 * Errors carry a short code that the page turns into a sentence.
 */
export function editDraft(form: FormSchema, labels: Record<string, string>, data: FormData, instructions: Record<string, string> = {}) {
  const next = { ...labels };
  const help = { ...instructions };
  const text = (k: string) => String(data.get(k) ?? "").trim();
  const on = (k: string) => data.get(k) === "on";
  // One-click add from the toolbox, and the Delete button on a card.
  const [what, direction, key] = text("move").split(":");
  const quick = ADDABLE.find(([k]) => k === text("add"))?.[0];
  if (quick || text("add") === "section") {
    const taken = new Set(form.sections.flatMap((s) => [s.key, ...s.fields.map((f) => f.key)]));
    let n = 1;
    while (taken.has(`new_question_${n}`) || taken.has(`new_section_${n}`)) n++;
    data.set("newLabel", `New question ${n}`);
    data.set("newType", quick ?? "text");
    data.set("newSection", quick ? (form.sections.at(-1)?.key ?? "__new") : "__new");
    data.set("newSectionName", `New section ${n}`);
  }
  if (text("name")) next["service.name"] = text("name").slice(0, 120);

  // Settings that belong to one answer type. Reading them again replaces whatever the question had.
  const build = (key: string, kind: Kind, id: string, old?: FormField): FormField => {
    const same = old && kindOf(old) === kind;
    const f: FormField = same
      ? { ...old }
      : { key, type: kind === "digits" ? "text" : kind, required: false, sensitive: false, optionLabels: "translated", ...(old?.showIf ? { showIf: old.showIf } : {}) };
    if (kind === "text" && !same) f.maxLength = 160;
    if (kind === "long_text" && !same) f.maxLength = 2000;
    if (kind === "number") f.integer = true;
    if (kind === "digits") {
      const n = data.has(`digits${id}`) ? Number(text(`digits${id}`) || 0) : same && old.minLength === old.maxLength ? (old.maxLength ?? 0) : 0;
      if (!Number.isInteger(n) || n < 0 || n > 40) throw new Error("digits");
      f.digits = true;
      f.maxLength = n || 40;
      if (n) f.minLength = n;
      else delete f.minLength;
    }
    if (isList(kind)) {
      const typed = data.has(`options${id}`) ? [...new Set(text(`options${id}`).split(/\r?\n/).map((o) => o.trim()).filter(Boolean))] : null;
      if (!same || (typed && typed.join("\n") !== choicesOf(old, labels).join("\n"))) {
        const options = typed ?? ["Option 1", "Option 2"];
        if (options.length < 2 || options.length > 30 || options.some((o) => o.length > 60)) throw new Error("options");
        Object.assign(f, { options, optionLabels: "literal" });
        delete f.defaults;
      }
    }
    if (kind === "file") {
      const files = Number(text(`maxFiles${id}`) || f.maxFiles || 1);
      const mb = Number(text(`maxMb${id}`) || (f.maxBytes ?? 5 * 1048576) / 1048576);
      if (!Number.isInteger(files) || files < 1 || files > 5 || !(mb >= 1 && mb <= 10)) throw new Error("file");
      f.accept = f.accept ?? ["application/pdf", "image/jpeg", "image/png"];
      f.maxFiles = files;
      f.maxBytes = Math.round(mb * 1048576);
    }
    return f;
  };

  const express = form.sections.flatMap((s) => s.fields).find((f) => f.key === "express");
  let sections: FormSection[] = form.sections.map((s) => {
    if (text(`sectionName.${s.key}`)) next[`section.${s.key}`] = text(`sectionName.${s.key}`).slice(0, 120);
    return { ...s, fields: [] };
  });
  // Questions moved to another section join the end of it, after the ones already there.
  const moved: [FormSection, FormField][] = [];
  for (const s of form.sections) {
    for (const f of s.fields) {
      if (f.key === "express" || on(`remove.${f.key}`) || (what === "delete" && key === f.key) || on(`removeSection.${s.key}`)) continue;
      if (text(`label.${f.key}`)) next[`field.${f.key}`] = text(`label.${f.key}`).slice(0, 200);
      if (data.has(`help.${f.key}`)) {
        if (text(`help.${f.key}`)) help[`field.${f.key}`] = text(`help.${f.key}`).slice(0, 300);
        else delete help[`field.${f.key}`];
      }
      const kind = (ADDABLE.find(([k]) => k === text(`type.${f.key}`))?.[0] ?? kindOf(f)) as Kind;
      const target = sections.find((x) => x.key === (text(`section.${f.key}`) || s.key)) ?? sections.find((x) => x.key === s.key)!;
      const edited = { ...build(f.key, kind, `.${f.key}`, f), required: on(`required.${f.key}`), sensitive: on(`private.${f.key}`) };
      if (target.key === s.key) target.fields.push(edited);
      else moved.push([target, edited]);
    }
  }
  for (const [target, field] of moved) target.fields.push(field);

  const label = text("newLabel");
  if (label) {
    const kind = ADDABLE.find(([k]) => k === text("newType"))?.[0];
    const key = slugify(label);
    if (!kind || !key) throw new Error("new");
    if (key === "express" || sections.some((s) => s.fields.some((f) => f.key === key))) throw new Error("duplicate");
    let section = sections.find((s) => s.key === text("newSection"));
    if (text("newSection") === "__new") {
      const title = text("newSectionName").slice(0, 120);
      const sectionKey = slugify(title);
      if (!sectionKey || sections.some((s) => s.key === sectionKey)) throw new Error("section");
      section = { key: sectionKey, fields: [] };
      sections.push(section);
      next[`section.${sectionKey}`] = title;
    }
    if (!section) throw new Error("section");
    section.fields.push({ ...build(key, kind, ".new"), required: on("newRequired"), sensitive: on("newPrivate") });
    next[`field.${key}`] = label.slice(0, 200);
    if (text("newHelp")) help[`field.${key}`] = text("newHelp").slice(0, 300);
  }

  const by = direction === "up" ? -1 : 1;
  if (what === "section") swap(sections, sections.findIndex((s) => s.key === key), by);
  if (what === "field") {
    for (const s of sections) swap(s.fields, s.fields.findIndex((f) => f.key === key), by);
  }

  sections = sections.filter((s) => s.fields.length > 0);
  if (express && sections.length) sections[sections.length - 1]!.fields.push(express);
  return { form: parseFormSchema({ version: 1, sections }), labels: next, instructions: help };
}
