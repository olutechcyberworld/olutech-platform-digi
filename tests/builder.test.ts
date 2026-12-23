import { describe, expect, it } from "vitest";
import { processAnswers } from "../src/lib/services/answers";
import { editDraft } from "../src/lib/services/draft-edit";
import { newService } from "../src/lib/services/new-service";

const blank = newService("Test service", "document-preparation", "1000");
const add = (entries: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ newSection: "your_details", newRequired: "on", ...entries })) f.set(k, v);
  return editDraft(blank.p_form, blank.p_labels, f).form;
};
const codes = (form: ReturnType<typeof add>, raw: Record<string, unknown>) => processAnswers(form, raw).errors.map((e) => `${e.field}:${e.code}`);

describe("form builder", () => {
  it("makes a numbers-only question that accepts nothing else", () => {
    const form = add({ newLabel: "Account code", newType: "digits", "digits.new": "6" });
    expect(codes(form, { account_code: "12a456" })).toContain("account_code:invalid_characters");
    expect(codes(form, { account_code: "12345" })).toContain("account_code:too_short");
    expect(codes(form, { account_code: "123456" }).filter((c) => c.startsWith("account"))).toEqual([]);
  });
  it("refuses an answer that is not one of the listed choices", () => {
    const form = add({ newLabel: "Level", newType: "select", "options.new": "ND\nHND" });
    expect(codes(form, { level: "<script>" }).some((c) => c.startsWith("level:"))).toBe(true);
    expect(codes(form, { level: "ND" }).filter((c) => c.startsWith("level"))).toEqual([]);
    expect(() => add({ newLabel: "Level", newType: "select", "options.new": "ND" })).toThrow();
  });
  const apply = (form: ReturnType<typeof add>, entries: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(entries)) f.set(k, v);
    return editDraft(form, blank.p_labels, f);
  };
  const keys = (form: ReturnType<typeof add>) => form.sections.map((s) => s.fields.map((f) => f.key));

  it("reorders questions and sections, and moves a question between them", () => {
    const two = add({ newLabel: "Matric", newType: "text", newSection: "__new", newSectionName: "School" });
    expect(keys(two)).toEqual([["full_name", "phone"], ["matric"]]);
    expect(keys(apply(two, { move: "field:up:phone" }).form)).toEqual([["phone", "full_name"], ["matric"]]);
    expect(keys(apply(two, { move: "section:up:school" }).form)).toEqual([["matric"], ["full_name", "phone"]]);
    expect(keys(apply(two, { "section.phone": "school" }).form)).toEqual([["full_name"], ["matric", "phone"]]);
    expect(keys(apply(two, { "removeSection.school": "on" }).form)).toEqual([["full_name", "phone"]]);
  });
  it("edits the choices and help text of an existing question", () => {
    const form = add({ newLabel: "Level", newType: "select", "options.new": "ND\nHND" });
    const next = apply(form, { "options.level": "ND\nHND\nBSc", "help.level": "Your current level" });
    expect(next.form.sections[0]!.fields.at(-1)!.options).toEqual(["ND", "HND", "BSc"]);
    expect(next.instructions["field.level"]).toBe("Your current level");
    expect(() => apply(form, { "options.level": "ND" })).toThrow("options");
  });
  it("keeps a whole-number question whole", () => {
    expect(codes(add({ newLabel: "Copies", newType: "number" }), { copies: 1.5 }).some((c) => c.startsWith("copies:"))).toBe(true);
  });
  it("adds and deletes questions with one click", () => {
    const run = (entries: Record<string, string>, form = blank.p_form) => {
      const f = new FormData();
      for (const [k, v] of Object.entries(entries)) f.set(k, v);
      return editDraft(form, blank.p_labels, f).form;
    };
    const list = run({ add: "select" });
    expect(list.sections[0]!.fields.at(-1)).toMatchObject({ key: "new_question_1", options: ["Option 1", "Option 2"] });
    expect(run({ add: "section" }).sections.map((s) => s.key)).toEqual(["your_details", "new_section_1"]);
    expect(run({ move: "delete:field:phone" }).sections[0]!.fields.map((f) => f.key)).toEqual(["full_name"]);
  });
});
