import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fill } from "@/lib/i18n/fill";
import { addWorkingDays, lagosWeekday, nextStage, parseWorkflow, stageById, turnaroundDue, WorkflowError, type Workflow } from "@/lib/workflow/definition";

const cv = JSON.parse(readFileSync("config/services/cv.v1.json", "utf8")).workflow;
const valid = (): Workflow => JSON.parse(JSON.stringify(cv));
const problems = (input: unknown): string[] => {
  try { parseWorkflow(input); return []; } catch (e) { return e instanceof WorkflowError ? e.problems : [String(e)]; }
};

describe("the CV workflow definition", () => {
  it("is valid and follows the journey the platform runs", () => {
    const wf = parseWorkflow(cv);
    expect(wf.stages.map((s) => s.id)).toEqual(["payment", "paid", "delivered", "revision", "completed"]);
    expect(nextStage(wf, "payment")).toBe("paid");
    expect(nextStage(wf, "paid")).toBe("delivered");
    expect(nextStage(wf, "delivered", "confirm")).toBe("completed");
    expect(nextStage(wf, "delivered", "revision")).toBe("revision");
    expect(nextStage(wf, "revision")).toBe("delivered");
    expect(nextStage(wf, "completed")).toBeNull();
    expect(nextStage(wf, "delivered", "something_else")).toBeNull();
    expect(nextStage(wf, "nowhere")).toBeNull();
    expect(stageById(wf, "paid")?.turnaroundWorkingDays).toBe(2);
  });
  it("uses only the stage names the database functions set, and every name they set exists", () => {
    const wf = parseWorkflow(cv);
    const ids = new Set(wf.stages.map((s) => s.id));
    const sqlFiles = ["20261130000300_create_service_request.sql", "20261205000100_payments_and_staff_access.sql", "20261206000100_workflow_documents_delivery.sql"];
    const used = new Set<string>();
    for (const f of sqlFiles) {
      const sql = readFileSync(`supabase/migrations/${f}`, "utf8");
      for (const m of sql.matchAll(/current_stage\s*(?:=|in)\s*\(?\s*((?:'[a-z_]+'\s*,?\s*)+)/g)) for (const lit of m[1].matchAll(/'([a-z_]+)'/g)) used.add(lit[1]);
    }
    expect(used.size).toBeGreaterThanOrEqual(5);
    for (const name of used) expect(ids.has(name), `the database sets stage "${name}" but the workflow has no such stage`).toBe(true);
    for (const id of ids) expect(used.has(id), `the workflow has stage "${id}" that no database function ever sets`).toBe(true);
  });
  it("promises two working days, which the generated migration also carries", () => {
    const sql = readFileSync("supabase/migrations/20261206000200_cv_workflow.sql", "utf8");
    expect(sql).toContain('"turnaroundWorkingDays":2');
    // a published version is immutable and must never be changed by this file
    expect(sql).toContain("and sv.status = 'draft'");
  });
});

describe("workflow validation", () => {
  it("refuses a shape that is not a workflow", () => {
    expect(problems(null).length).toBeGreaterThan(0);
    expect(problems({}).length).toBeGreaterThan(0);
    expect(problems({ version: 2, stages: [] }).length).toBeGreaterThan(0);
    expect(problems({ version: 1, stages: [] }).length).toBeGreaterThan(0);
    const extra = valid() as unknown as { stages: Record<string, unknown>[] };
    extra.stages[0].mystery = 1;
    expect(problems(extra).length).toBeGreaterThan(0);
  });
  it("refuses duplicate ids, missing targets, self loops, unreachable stages and a missing end", () => {
    const dup = valid(); dup.stages[1].id = "payment";
    expect(problems(dup).join("|")).toMatch(/used twice/);
    const missing = valid(); missing.stages[0].next = "ghost";
    expect(problems(missing).join("|")).toMatch(/does not exist/);
    const self = valid(); self.stages[1].next = "paid";
    expect(problems(self).join("|")).toMatch(/leads to itself/);
    const orphan = valid(); orphan.stages.push({ id: "island", step: "delivery_confirmation", title: "Island" });
    expect(problems(orphan).join("|")).toMatch(/can never be reached/);
    const noEnd = valid(); noEnd.stages = noEnd.stages.filter((s) => s.id !== "completed"); delete noEnd.stages.find((s) => s.id === "delivered")!.on!.confirm;
    expect(problems(noEnd).join("|")).toMatch(/needs an on.confirm|no final stage/);
  });
  it("checks what each step needs and must not have", () => {
    const noRole = valid(); delete noRole.stages[1].role;
    expect(problems(noRole).join("|")).toMatch(/needs role/);
    const noTurn = valid(); delete noTurn.stages[1].turnaroundWorkingDays;
    expect(problems(noTurn).join("|")).toMatch(/needs turnaroundWorkingDays/);
    const zero = valid(); zero.stages[1].turnaroundWorkingDays = 0;
    expect(problems(zero).length).toBeGreaterThan(0);
    const noTimeout = valid(); delete noTimeout.stages[2].timeoutDays;
    expect(problems(noTimeout).join("|")).toMatch(/needs timeoutDays/);
    const badBranch = valid(); badBranch.stages[2].on!.surprise = "completed";
    expect(problems(badBranch).join("|")).toMatch(/unknown branch/);
    const both = valid(); both.stages[2].next = "completed";
    expect(problems(both).join("|")).toMatch(/both next and on/);
    const noRevisions = valid(); delete noRevisions.stages[3].includedRevisions;
    expect(problems(noRevisions).join("|")).toMatch(/needs includedRevisions/);
    const finalWithNext = valid(); finalWithNext.stages[4].next = "payment";
    expect(problems(finalWithNext).join("|")).toMatch(/must not have next/);
    const badId = valid(); badId.stages[0].id = "Payment!";
    expect(problems(badId).length).toBeGreaterThan(0);
  });
  it("refuses a step that is in the library but not built, so nothing can be published that cannot run", () => {
    const wf = valid(); wf.stages[1] = { id: "paid", step: "collect_one_time_secret", title: "Secret", next: "delivered" };
    expect(problems(wf).join("|")).toMatch(/not built yet/);
    const unknown = valid() as unknown as { stages: Record<string, unknown>[] };
    unknown.stages[1].step = "teleport";
    expect(problems(unknown).length).toBeGreaterThan(0);
  });
  it("reports every problem at once, not only the first", () => {
    const wf = valid(); wf.stages[1].id = "payment"; wf.stages[0].next = "ghost"; delete wf.stages[2].timeoutDays;
    expect(problems(wf).length).toBeGreaterThanOrEqual(3);
  });
});

describe("working days in Nigerian time", () => {
  const at = (iso: string) => new Date(iso);
  it("names the weekday in Lagos, not UTC", () => {
    expect(lagosWeekday(at("2026-12-07T12:00:00Z"))).toBe(1); // Monday
    expect(lagosWeekday(at("2026-12-06T23:30:00Z"))).toBe(1); // 00:30 Monday in Lagos, still Sunday in UTC
    expect(lagosWeekday(at("2026-12-05T12:00:00Z"))).toBe(6); // Saturday
  });
  it("skips weekends and keeps the time of day", () => {
    expect(addWorkingDays(at("2026-12-07T10:00:00Z"), 2).toISOString()).toBe("2026-12-09T10:00:00.000Z"); // Mon to Wed
    expect(addWorkingDays(at("2026-12-10T10:00:00Z"), 2).toISOString()).toBe("2026-12-14T10:00:00.000Z"); // Thu to Mon
    expect(addWorkingDays(at("2026-12-11T14:00:00Z"), 2).toISOString()).toBe("2026-12-15T14:00:00.000Z"); // Fri to Tue
    expect(addWorkingDays(at("2026-12-05T10:00:00Z"), 2).toISOString()).toBe("2026-12-08T10:00:00.000Z"); // Sat to Tue
    expect(addWorkingDays(at("2026-12-07T10:00:00Z"), 0).toISOString()).toBe("2026-12-07T10:00:00.000Z");
    expect(addWorkingDays(at("2026-12-07T10:00:00Z"), 5).toISOString()).toBe("2026-12-14T10:00:00.000Z");
  });
  it("refuses a negative or fractional number of days", () => {
    expect(() => addWorkingDays(new Date(), -1)).toThrow();
    expect(() => addWorkingDays(new Date(), 1.5)).toThrow();
  });
  it("gives the first delivery time from the workflow", () => {
    expect(turnaroundDue(parseWorkflow(cv), at("2026-12-11T14:00:00Z"))?.toISOString()).toBe("2026-12-15T14:00:00.000Z");
    const none = parseWorkflow({ version: 1, stages: [{ id: "payment", step: "confirm_payment", title: "P", next: "done" }, { id: "done", step: "delivery_confirmation", title: "D" }] });
    expect(turnaroundDue(none, new Date())).toBeNull();
  });
});

describe("filling messages", () => {
  it("replaces named placeholders and leaves unknown ones visible", () => {
    expect(fill("Sent to {email} by {date}", { email: "a***@x.com", date: "7 December" })).toBe("Sent to a***@x.com by 7 December");
    expect(fill("{n} left", { n: 2 })).toBe("2 left");
    expect(fill("Hello {name}", {})).toBe("Hello {name}");
  });
});
