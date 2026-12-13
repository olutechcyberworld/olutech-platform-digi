import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createMemoryProvider } from "@/lib/email/memory";
import { createMemoryStorage } from "@/lib/files/storage";
import { SubrequestBudget } from "@/lib/jobs/budget";
import { runDaily, runHourly, type JobDeps } from "@/lib/jobs/run";

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const T3 = "33333333-3333-4333-8333-333333333333";
const R1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const R2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type Handler = (args: Record<string, unknown>) => unknown;
/** A fake database: each function name maps to a handler. An unknown function is a test mistake and throws. Calls are logged in order. */
function fakeAdmin(handlers: Record<string, Handler>) {
  const calls: { fn: string; args: Record<string, unknown> | undefined }[] = [];
  const admin = {
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      calls.push({ fn, args });
      const h = handlers[fn];
      if (!h) throw new Error(`unexpected rpc ${fn}`);
      try { return { data: h(args ?? {}), error: null }; } catch (e) { return { data: null, error: { code: (e as { code?: string }).code ?? "XX000", message: "Secret Name leaked" } }; }
    },
  } as unknown as SupabaseClient;
  return { admin, calls, names: () => calls.map((c) => c.fn) };
}

const quiet: Record<string, Handler> = {
  job_expire_unpaid: () => 0, job_expire_underpaid: () => 0, job_expire_waiting: () => 0,
  job_due_for_purge: () => [], job_claim_reminders: () => [], record_job_run: () => null,
};

function deps(over: Omit<Partial<JobDeps>, "budget"> & { handlers?: Record<string, Handler>; budget?: number }) {
  const db = fakeAdmin({ ...quiet, ...over.handlers });
  const storage = over.storage ?? createMemoryStorage();
  const real = createMemoryProvider();
  const test = createMemoryProvider();
  const d: JobDeps = {
    admin: db.admin, storage, email: over.email ?? (() => real), testEmail: over.testEmail ?? test,
    siteUrl: "https://digitalhub.example.com", budget: new SubrequestBudget(over.budget ?? 40),
    now: () => new Date("2026-12-11T10:00:00Z"),
  };
  return { d, db, real, test, storage };
}

describe("the hourly job", () => {
  it("runs the steps in order, ends with the log entry, and reports counts only", async () => {
    const { d, db } = deps({ handlers: { job_expire_unpaid: () => 2, job_expire_underpaid: () => 1, job_expire_waiting: () => 3 } });
    const s = await runHourly(d);
    expect(db.names()).toEqual(["job_expire_unpaid", "job_expire_underpaid", "job_expire_waiting", "job_due_for_purge", "job_claim_reminders", "record_job_run"]);
    expect(s).toMatchObject({ job: "hourly", ok: true, errors: [], steps: { expiredUnpaid: 2, expiredUnderpaid: 1, closedWaiting: 3 } });
    const log = db.calls.at(-1)!;
    expect(log.args).toMatchObject({ p_job: "hourly", p_ok: true });
  });

  it("deletes a ticket's files before it purges the ticket, and purges only tickets whose files all went", async () => {
    const storage = createMemoryStorage();
    for (const p of ["tickets/T1/a", "tickets/T1/b", "tickets/T2/a"]) await storage.put(p, new Uint8Array([1]), "application/pdf");
    const order: string[] = [];
    const realRemove = storage.remove.bind(storage);
    storage.remove = async (paths) => { order.push(`remove:${paths.length}`); return realRemove(paths); };
    const { d, db } = deps({
      storage,
      handlers: {
        job_due_for_purge: () => [
          { out_ticket_id: T1, out_reference: "DH-1", out_paths: ["tickets/T1/a", "tickets/T1/b"] },
          { out_ticket_id: T2, out_reference: "DH-2", out_paths: ["tickets/T2/a"] },
          { out_ticket_id: T3, out_reference: "DH-3", out_paths: [] },
        ],
        job_purge_tickets: (a) => { order.push("purge"); return (a.p_ids as string[]).map((id) => ({ out_ticket_id: id, out_ok: true, out_error: null })); },
      },
    });
    const s = await runHourly(d);
    expect(order).toEqual(["remove:3", "purge"]);
    expect(storage.objects.size).toBe(0);
    expect(db.calls.find((c) => c.fn === "job_purge_tickets")!.args).toEqual({ p_ids: [T1, T2, T3] });
    expect(s.steps).toMatchObject({ purgeDue: 3, purged: 3, purgeFailed: 0 });
  });

  it("does not purge any ticket whose files could not be deleted, and leaves it for the next run", async () => {
    const storage = createMemoryStorage();
    await storage.put("tickets/T1/a", new Uint8Array([1]), "application/pdf");
    storage.failNext("remove");
    const { d, db } = deps({
      storage,
      handlers: {
        job_due_for_purge: () => [{ out_ticket_id: T1, out_reference: "DH-1", out_paths: ["tickets/T1/a"] }, { out_ticket_id: T2, out_reference: "DH-2", out_paths: [] }],
        job_purge_tickets: (a) => (a.p_ids as string[]).map((id) => ({ out_ticket_id: id, out_ok: true, out_error: null })),
      },
    });
    const s = await runHourly(d);
    expect(db.calls.find((c) => c.fn === "job_purge_tickets")!.args).toEqual({ p_ids: [T2] });
    expect(s.steps).toMatchObject({ purgeWaitingOnFiles: 1, purged: 1 });
    expect(storage.objects.has("tickets/T1/a")).toBe(true);
  });

  it("removes many files in chunks of 100 and still purges only complete tickets", async () => {
    const storage = createMemoryStorage();
    const paths = Array.from({ length: 230 }, (_, i) => `tickets/T1/${i}`);
    for (const p of paths) await storage.put(p, new Uint8Array([1]), "application/pdf");
    const sizes: number[] = [];
    const realRemove = storage.remove.bind(storage);
    storage.remove = async (p) => { sizes.push(p.length); return realRemove(p); };
    const { d } = deps({
      storage,
      handlers: {
        job_due_for_purge: () => [{ out_ticket_id: T1, out_reference: "DH-1", out_paths: paths }],
        job_purge_tickets: (a) => (a.p_ids as string[]).map((id) => ({ out_ticket_id: id, out_ok: true, out_error: null })),
      },
    });
    await runHourly(d);
    expect(sizes).toEqual([100, 100, 30]);
  });

  it("stops one failing step from stopping the others, reports it by name only, and marks the run failed", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { d, db } = deps({ handlers: { job_expire_underpaid: () => { throw Object.assign(new Error("x"), { code: "42501" }); }, job_expire_waiting: () => 4 } });
    const s = await runHourly(d);
    expect(s.ok).toBe(false);
    expect(s.errors).toEqual(["expiredUnderpaid"]);
    expect(s.steps).toMatchObject({ closedWaiting: 4, expiredUnderpaidFailed: "JobDbError" });
    expect(db.calls.at(-1)!.args).toMatchObject({ p_ok: false });
    // Neither the summary, the log entry nor the console carries the database message.
    expect(JSON.stringify([s, db.calls.at(-1), spy.mock.calls])).not.toContain("Secret Name");
    spy.mockRestore();
  });

  it("reports a failed run when the log entry itself cannot be written", async () => {
    const { d } = deps({ handlers: { record_job_run: () => { throw new Error("down"); } } });
    const s = await runHourly(d);
    expect(s.ok).toBe(false);
    expect(s.errors).toContain("log");
  });
});

describe("the budget of outside calls", () => {
  const manyReminders = (n: number, isTest = false) => Array.from({ length: n }, (_, i) => ({
    out_reminder_id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, out_kind: "deletion_warning_1", out_reference: `DH-${i}`, out_is_test: isTest,
    out_purge_due_at: "2026-12-14T10:00:00Z", out_email: `c${i}@example.com`, out_language: "en", out_attempts: 0,
  }));

  it("never makes more calls than its budget, and counts them", async () => {
    const { d, db, real } = deps({
      budget: 14,
      handlers: { job_claim_reminders: () => manyReminders(15), job_record_reminders: (a) => ({ sent: (a.p_results as unknown[]).length, retry: 0, failed: 0 }) },
    });
    const s = await runHourly(d);
    // 3 expiry calls + 1 purge listing + 1 claim = 5; 1 record and 1 log are kept back; the rest are emails.
    expect(real.sent.length).toBe(14 - 5 - 1 - 1);
    expect(s.subrequests).toBeLessThanOrEqual(14);
    expect(db.names().at(-2)).toBe("job_record_reminders");
    // The reminders not sent are not recorded, so the next run claims them again.
    expect((db.calls.find((c) => c.fn === "job_record_reminders")!.args!.p_results as unknown[]).length).toBe(real.sent.length);
  });

  it("skips a step it cannot afford, says so, and is still ok", async () => {
    const { d, db } = deps({ budget: 3 });
    const s = await runHourly(d);
    // Three calls: two steps, and the one kept back for the log entry.
    expect(db.names()).toEqual(["job_expire_unpaid", "job_expire_underpaid", "record_job_run"]);
    expect(s.ok).toBe(true);
    expect(s.steps).toMatchObject({ closedWaitingSkipped: "budget", purgeSkipped: "budget", remindersSkipped: "budget" });
  });

  it("sends the default 15 emails when the budget is the free plan's 40", async () => {
    const { d, real } = deps({ handlers: { job_claim_reminders: () => manyReminders(20), job_record_reminders: (a) => ({ sent: (a.p_results as unknown[]).length, retry: 0, failed: 0 }) } });
    await runHourly(d);
    expect(real.sent.length).toBe(15);
  });
});

describe("reminder emails", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    out_reminder_id: R1, out_kind: "deletion_warning_1", out_reference: "DH-7K4M2", out_is_test: false, out_purge_due_at: "2026-12-14T10:00:00Z",
    out_email: "ada@example.com", out_language: "en", out_attempts: 0, ...over,
  });

  it("sends each reminder once to its own address with the reminder id as the idempotency key, and records the results", async () => {
    const { d, db, real } = deps({ handlers: { job_claim_reminders: () => [row(), row({ out_reminder_id: R2, out_kind: "post_deletion_notice", out_email: "bola@example.com" })], job_record_reminders: () => ({ sent: 2, retry: 0, failed: 0 }) } });
    const s = await runHourly(d);
    expect(real.sent.map((m) => [m.to, m.idempotencyKey])).toEqual([["ada@example.com", `reminder-${R1}`], ["bola@example.com", `reminder-${R2}`]]);
    expect(db.calls.find((c) => c.fn === "job_record_reminders")!.args).toEqual({ p_results: [{ id: R1, ok: true }, { id: R2, ok: true }] });
    expect(s.steps).toMatchObject({ remindersDue: 2, remindersSent: 2 });
  });

  it("sends a test ticket's reminder only through the log provider, never the real one, and spends no call on it", async () => {
    const { d, real, test } = deps({ handlers: { job_claim_reminders: () => [row({ out_is_test: true })], job_record_reminders: () => ({ sent: 1, retry: 0, failed: 0 }) } });
    const email = vi.fn(() => real);
    const s = await runHourly({ ...d, email });
    expect(real.sent).toHaveLength(0);
    expect(email).not.toHaveBeenCalled();
    expect(test.sent).toHaveLength(1);
    expect(s.subrequests).toBe(3 + 1 + 1 + 1 + 1); // three expiries, the purge list, the claim, the record and the log entry
  });

  it("reports a provider failure with its code and whether it can be retried", async () => {
    const failing = { name: "x", send: async () => ({ ok: false as const, retryable: false, error: "resend:invalid_from" }) };
    const { d, db } = deps({ email: () => failing, handlers: { job_claim_reminders: () => [row()], job_record_reminders: () => ({ sent: 0, retry: 0, failed: 1 }) } });
    await runHourly(d);
    expect(db.calls.find((c) => c.fn === "job_record_reminders")!.args).toEqual({ p_results: [{ id: R1, ok: false, error: "resend:invalid_from", retryable: false }] });
  });

  it("treats a provider that throws as a retryable failure instead of losing the other results", async () => {
    let n = 0;
    const flaky = { name: "x", send: async () => { n += 1; if (n === 1) throw new Error("boom"); return { ok: true as const, providerMessageId: "m" }; } };
    const { d, db } = deps({ email: () => flaky, handlers: { job_claim_reminders: () => [row(), row({ out_reminder_id: R2 })], job_record_reminders: () => ({ sent: 1, retry: 1, failed: 0 }) } });
    await runHourly(d);
    expect(db.calls.find((c) => c.fn === "job_record_reminders")!.args).toEqual({ p_results: [{ id: R1, ok: false, error: "send_exception", retryable: true }, { id: R2, ok: true }] });
  });

  it("records what a test ticket sent even when the real email settings are wrong, then reports the run as failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { d, db } = deps({
      email: () => { throw new Error("Invalid or missing email settings"); },
      handlers: { job_claim_reminders: () => [row({ out_is_test: true }), row({ out_reminder_id: R2 })], job_record_reminders: () => ({ sent: 1, retry: 0, failed: 0 }) },
    });
    const s = await runHourly(d);
    expect(db.calls.find((c) => c.fn === "job_record_reminders")!.args).toEqual({ p_results: [{ id: R1, ok: true }] });
    expect(s.ok).toBe(false);
    expect(s.errors).toEqual(["reminders"]);
  });

  it("puts the reference, the date in Nigerian time and a link in the email, and no name or file title", async () => {
    const { d, real } = deps({ handlers: { job_claim_reminders: () => [row({ out_purge_due_at: "2026-12-14T23:30:00Z" })], job_record_reminders: () => ({ sent: 1, retry: 0, failed: 0 }) } });
    await runHourly(d);
    const m = real.sent[0];
    expect(m.subject).toContain("DH-7K4M2");
    expect(m.text).toContain("15 December 2026"); // 23:30 UTC is 00:30 on the 15th in Nigeria
    expect(m.text).toContain("https://digitalhub.example.com/account/requests/DH-7K4M2");
    expect(m.attachments).toBeUndefined();
  });
});

describe("the daily job", () => {
  it("deletes orphaned files and logs the run, and does nothing else", async () => {
    const storage = createMemoryStorage();
    await storage.put("tickets/x/1", new Uint8Array([1]), "application/pdf");
    await storage.put("tickets/y/1", new Uint8Array([1]), "application/pdf");
    const { d, db } = deps({ storage, handlers: { job_orphan_files: () => [{ out_name: "tickets/x/1" }] } });
    const s = await runDaily(d);
    expect(db.names()).toEqual(["job_orphan_files", "record_job_run"]);
    expect([...storage.objects.keys()]).toEqual(["tickets/y/1"]);
    expect(s).toMatchObject({ job: "daily", ok: true, steps: { orphansFound: 1, orphansRemoved: 1 } });
    expect(db.calls.find((c) => c.fn === "job_orphan_files")!.args).toEqual({ p_older_than_hours: 24, p_limit: 100 });
  });

  it("reports a failed run when a file cannot be deleted, so the schedule shows an error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const storage = createMemoryStorage();
    await storage.put("tickets/x/1", new Uint8Array([1]), "application/pdf");
    storage.failNext("remove");
    const { d } = deps({ storage, handlers: { job_orphan_files: () => [{ out_name: "tickets/x/1" }] } });
    const s = await runDaily(d);
    expect(s.ok).toBe(false);
    expect(s.errors).toEqual(["orphans"]);
  });

  it("makes no storage call when there is nothing to delete", async () => {
    const storage = createMemoryStorage();
    const remove = vi.spyOn(storage, "remove");
    const { d } = deps({ storage, handlers: { job_orphan_files: () => [] } });
    await runDaily(d);
    expect(remove).not.toHaveBeenCalled();
  });
});
