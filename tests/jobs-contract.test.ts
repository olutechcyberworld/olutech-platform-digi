import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const jobs = readFileSync("supabase/migrations/20261210000100_scheduled_jobs.sql", "utf8");
const base = readFileSync("supabase/migrations/20261126000200_tickets_money_documents.sql", "utf8");
const wrappers = readFileSync("src/lib/jobs/db.ts", "utf8");

/** The text of one function in the jobs migration, from its header to its closing line. */
function fn(name: string): string {
  const start = jobs.indexOf(`function public.${name}(`);
  expect(start, `${name} is defined`).toBeGreaterThan(-1);
  return jobs.slice(start, jobs.indexOf("\nend $$;", start) > 0 ? jobs.indexOf("\nend $$;", start) : jobs.indexOf("$$;", start + 40));
}
function returnColumns(name: string): string[] {
  const text = fn(name);
  const m = /returns table \(([^)]*)\)/.exec(text.replace(/\n/g, " "));
  expect(m, `${name} returns a table`).not.toBeNull();
  return m![1].split(",").map((c) => c.trim().split(/\s+/)[0]).sort();
}
function zodKeys(objectName: string): string[] {
  const start = wrappers.indexOf(`const ${objectName} = z.object({`);
  expect(start, objectName).toBeGreaterThan(-1);
  const body = wrappers.slice(start, wrappers.indexOf("});", start));
  return [...body.matchAll(/\b(out_[a-z_]+):/g)].map((m) => m[1]).sort();
}

describe("the contract between the job functions and their wrappers", () => {
  it("calls only functions the migration defines, with the argument names they declare", () => {
    const calls = [...wrappers.matchAll(/call\(admin, "([a-z_]+)"(?:, (\{[^}]*\}))?\)/g)];
    expect(calls.length).toBeGreaterThanOrEqual(10);
    for (const [, name, args] of calls) {
      const text = fn(name);
      for (const key of [...(args ?? "").matchAll(/\b(p_[a-z_]+)\b/g)].map((m) => m[1])) expect(text, `${name}(${key})`).toContain(key);
    }
  });
  it("reads exactly the columns each listing function returns", () => {
    expect(returnColumns("job_due_for_purge")).toEqual(zodKeys("dueRow"));
    expect(returnColumns("job_purge_tickets")).toEqual(zodKeys("purgeRow"));
    expect(returnColumns("job_claim_reminders")).toEqual(zodKeys("reminderRow"));
    expect(returnColumns("job_orphan_files")).toEqual(zodKeys("orphanRow"));
    expect(returnColumns("job_status")).toEqual(zodKeys("statusRow"));
  });
  it("reports the three counts the wrapper expects from job_record_reminders", () => {
    expect(fn("job_record_reminders")).toMatch(/jsonb_build_object\('sent', v_sent, 'retry', v_again, 'failed', v_failed\)/);
  });
  it("uses only ticket states, close reasons and reminder kinds that the tables allow", () => {
    const statuses = /status\s+text not null default 'new' check \(status in \(([^)]*)\)/.exec(base.replace(/\n/g, " "))![1].match(/'[a-z_]+'/g)!.map((s) => s.slice(1, -1));
    const reasons = /close_reason\s+text check \(close_reason in \(([^)]*)\)/.exec(base.replace(/\n/g, " "))![1].match(/'[a-z_]+'/g)!.map((s) => s.slice(1, -1));
    const kinds = /kind\s+text not null check \(kind in \('delivery_reminder'([^)]*)\)/.exec(base.replace(/\n/g, " "))![1].match(/'[a-z_0-9]+'/g)!.map((s) => s.slice(1, -1));
    for (const s of ["expired", "closed", "awaiting_customer", "on_hold", "awaiting_payment", "delivered"]) expect(statuses, s).toContain(s);
    for (const r of ["unpaid_expiry", "abandoned", "hold_timeout"]) expect(reasons, r).toContain(r);
    for (const k of ["deletion_warning_1", "deletion_warning_2", "post_deletion_notice"]) expect(kinds, k).toContain(k);
    // The wrapper accepts exactly the three kinds the SQL sends.
    expect(wrappers).toMatch(/z\.enum\(\["deletion_warning_1", "deletion_warning_2", "post_deletion_notice"\]\)/);
    expect(fn("job_claim_reminders")).toContain("'deletion_warning_1', 'deletion_warning_2', 'post_deletion_notice'");
  });
  it("lets the purge keep exactly one kind of reminder, the notice that the files were deleted", () => {
    expect(jobs).toMatch(/delete from public\.reminders\s+where ticket_id = p_ticket_id and kind <> 'post_deletion_notice'/);
  });
  it("sets the same purge reason prefix that the runner and the notes describe", () => {
    expect(fn("job_purge_tickets")).toContain("'scheduled:' || coalesce(t.close_reason, t.status)");
  });
  it("tells staff what each unsettled state looks like by reading the same settings the SQL reads", () => {
    for (const key of ["unpaid_purge_hours", "hold_max_days"]) expect(jobs).toContain(`s.key = '${key}'`);
  });
});
