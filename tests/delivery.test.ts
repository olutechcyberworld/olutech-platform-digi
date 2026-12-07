import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deliverTicket } from "@/lib/delivery/deliver";
import { composeDeliveryEmail } from "@/lib/delivery/email";
import {
  attestDeletion, authorizeDownload, beginDelivery, confirmDelivery, CUSTOMER_REASONS, CustomerActionRejected, customerReasonFromMessage, finishDelivery,
  loadDeletionTasks, loadTicketDetail, loadWorkQueue, registerDeliverable, registerUpload, removeDeliverable, removeUpload, requestRevision,
} from "@/lib/documents/db";
import type { EmailMessage, EmailProvider, EmailResult } from "@/lib/email/types";
import { sha256Hex } from "@/lib/files/checksum";
import { createMemoryStorage } from "@/lib/files/storage";
import { getMessages } from "@/lib/i18n";
import { staffErrorKey, staffErrorMessage } from "@/lib/staff/messages";
import { StaffDbError } from "@/lib/staff/payments-db";
import { DELIVERY_PROBLEMS, DONE_MESSAGES, FILE_PROBLEMS, REVEAL_REASONS } from "@/lib/staff/work-text";

const TICKET = "11111111-1111-4111-8111-111111111111";
const DELIVERY = "22222222-2222-4222-8222-222222222222";
const DOC1 = "33333333-3333-4333-8333-333333333333";
const DOC2 = "44444444-4444-4444-8444-444444444444";
const enc = (s: string) => new TextEncoder().encode(s);

type Rpc = { fn: string; args: unknown };
function rpcClient(handlers: Record<string, (args: Record<string, unknown>) => { data?: unknown; error?: { message: string; code?: string } | null }>) {
  const calls: Rpc[] = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      calls.push({ fn, args });
      const h = handlers[fn];
      if (!h) throw new Error(`unexpected rpc ${fn}`);
      const r = h(args);
      return { data: r.data ?? null, error: r.error ?? null };
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe("the delivery email", () => {
  const base = { reference: "DH-7K4M2", fileNames: ["Ada CV.docx"], deleteOn: new Date("2026-12-21T10:00:00Z"), siteUrl: "https://digitalhub.olutechworld.com/" };
  it("tells the customer what to do now, when their files will be deleted, and where to go", () => {
    const m = composeDeliveryEmail(base);
    expect(m.subject).toBe("Your documents are ready (DH-7K4M2)");
    expect(m.text).toContain("DH-7K4M2");
    expect(m.text).toContain("21 December 2026");
    expect(m.text).toContain("https://digitalhub.olutechworld.com/account/requests/DH-7K4M2");
    expect(m.text).toMatch(/I have saved my files/);
    expect(m.text).toMatch(/cannot send them again/);
    expect(m.html).toContain("21 December 2026");
  });
  it("makes only claims the procedure can keep", () => {
    const all = (composeDeliveryEmail(base).text + composeDeliveryEmail(base).html).toLowerCase();
    for (const banned of ["100%", "guarantee", "completely private", "no copy", "never stored", "totally secure"]) expect(all).not.toContain(banned);
  });
  it("escapes anything that could break the HTML, and encodes the reference in the link", () => {
    const m = composeDeliveryEmail({ ...base, reference: 'DH-<b>"x"&' });
    expect(m.html).not.toContain("<b>");
    expect(m.html).toContain("&lt;b&gt;");
    expect(m.html).toContain("&quot;x&quot;");
    expect(m.text).toContain("DH-%3Cb%3E%22x%22%26");
  });
  it("shows the deletion date in Nigerian time, not UTC", () => {
    expect(composeDeliveryEmail({ ...base, deleteOn: new Date("2026-12-20T23:30:00Z") }).text).toContain("21 December 2026");
  });
});

describe("sending a delivery", () => {
  afterEach(() => vi.restoreAllMocks());

  async function setup(opts: { docs?: { id: string; filename: string; content: Uint8Array; checksum?: string }[]; send?: EmailResult; finishFails?: boolean; beginError?: string } = {}) {
    const storage = createMemoryStorage();
    const docs = opts.docs ?? [{ id: DOC1, filename: "Ada CV.docx", content: enc("the finished cv") }];
    const rows: { id: string; path: string; filename: string; mime: string; size_bytes: number; checksum: string }[] = [];
    for (const d of docs) {
      const path = `tickets/${TICKET}/${d.id}`;
      await storage.put(path, d.content, "application/pdf");
      rows.push({ id: d.id, path, filename: d.filename, mime: "application/pdf", size_bytes: d.content.length, checksum: d.checksum ?? (await sha256Hex(d.content)) });
    }
    const staff = rpcClient({
      begin_delivery: () => opts.beginError
        ? { error: { message: opts.beginError } }
        : { data: [{ out_delivery_id: DELIVERY, out_customer_email: "ada@example.com", out_language: "en", out_ticket_reference: "DH-7K4M2", out_grace_days: 14, out_documents: rows }] },
    });
    const admin = rpcClient({
      finish_delivery: () => (opts.finishFails ? { error: { message: "connection lost", code: "08006" } } : { data: "2026-12-21T10:00:00Z" }),
    });
    const sent: EmailMessage[] = [];
    const email: EmailProvider = { name: "fake", send: async (m) => { sent.push(m); return opts.send ?? { ok: true, providerMessageId: "prov-1" }; } };
    const run = () => deliverTicket({ staff: staff.client, admin: admin.client, storage, email, staffId: "staff-1", siteUrl: "https://dh.test", now: () => new Date("2026-12-07T10:00:00Z") }, TICKET);
    return { run, staff, admin, sent, storage };
  }

  it("sends one email to the verified address with every file, then records the send", async () => {
    const t = await setup({ docs: [{ id: DOC1, filename: "Ada CV.docx", content: enc("cv") }, { id: DOC2, filename: "Cover letter.pdf", content: enc("letter") }] });
    expect(await t.run()).toEqual({ ok: true, purgeDueAt: "2026-12-21T10:00:00Z" });
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0].to).toBe("ada@example.com");
    expect(t.sent[0].attachments?.map((a) => a.filename)).toEqual(["Ada CV.docx", "Cover letter.pdf"]);
    expect(t.sent[0].attachments?.[0].content).toEqual(enc("cv"));
    expect(t.sent[0].idempotencyKey).toBe(`delivery-${DELIVERY}`);
    expect(t.sent[0].tags).toEqual({ kind: "delivery" });
    expect(t.sent[0].text).toContain("21 December 2026");
    expect(t.admin.calls).toEqual([{ fn: "finish_delivery", args: { p_delivery_id: DELIVERY, p_staff_id: "staff-1", p_ok: true, p_provider_message_id: "prov-1", p_error: null } }]);
  });
  it("does nothing, and sends nothing, when the database refuses to begin", async () => {
    const t = await setup({ beginError: "workflow: no_verified_email" });
    await expect(t.run()).rejects.toMatchObject({ key: "workflow.no_verified_email" });
    expect(t.sent).toHaveLength(0);
    expect(t.admin.calls).toHaveLength(0);
  });
  it("stops, sends nothing and records a failure when a stored file no longer matches its checksum", async () => {
    const t = await setup({ docs: [{ id: DOC1, filename: "a.pdf", content: enc("changed on disk"), checksum: await sha256Hex(enc("what was uploaded")) }] });
    expect(await t.run()).toEqual({ ok: false, error: "checksum_mismatch", retryable: false });
    expect(t.sent).toHaveLength(0);
    expect(t.admin.calls[0].args).toMatchObject({ p_ok: false, p_error: "checksum_mismatch" });
  });
  it("records a failure and allows a retry when storage cannot be read", async () => {
    const t = await setup();
    t.storage.failNext("get");
    expect(await t.run()).toEqual({ ok: false, error: "file_unreadable", retryable: true });
    expect(t.sent).toHaveLength(0);
    expect(t.admin.calls[0].args).toMatchObject({ p_ok: false, p_error: "file_unreadable" });
  });
  it("refuses files that together exceed the email limit, before sending", async () => {
    const big = new Uint8Array(11 * 1024 * 1024);
    const t = await setup({ docs: [{ id: DOC1, filename: "a.pdf", content: big }, { id: DOC2, filename: "b.pdf", content: big }] });
    expect(await t.run()).toEqual({ ok: false, error: "attachments_too_large", retryable: false });
    expect(t.sent).toHaveLength(0);
  });
  it("records a failed send without marking anything delivered, and passes the retry advice on", async () => {
    const t = await setup({ send: { ok: false, retryable: true, error: "rate_limited" } });
    expect(await t.run()).toEqual({ ok: false, error: "send_failed", retryable: true });
    expect(t.admin.calls).toHaveLength(1);
    expect(t.admin.calls[0].args).toMatchObject({ p_ok: false, p_error: "rate_limited" });
    const hard = await setup({ send: { ok: false, retryable: false, error: "domain_not_verified" } });
    expect(await hard.run()).toEqual({ ok: false, error: "send_failed", retryable: false });
  });
  it("says so when the email went out but the record did not save, and a retry reuses the same key", async () => {
    const t = await setup({ finishFails: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await t.run()).toEqual({ ok: false, error: "not_recorded", retryable: true });
    expect(await t.run()).toEqual({ ok: false, error: "not_recorded", retryable: true });
    expect(t.sent.map((m) => m.idempotencyKey)).toEqual([`delivery-${DELIVERY}`, `delivery-${DELIVERY}`]);
  });
  it("has staff text for every failure it can report", () => {
    for (const key of ["checksum_mismatch", "file_unreadable", "attachments_too_large", "send_failed", "not_recorded"] as const) expect(DELIVERY_PROBLEMS[key]).toMatch(/\S/);
    for (const key of ["empty_file", "too_large", "type_not_allowed", "type_mismatch"] as const) expect(FILE_PROBLEMS[key]).toMatch(/\S/);
    expect(REVEAL_REASONS.length).toBeGreaterThan(1);
    for (const key of ["uploaded", "removed", "sent", "attested"]) expect(DONE_MESSAGES[key]).toMatch(/\S/);
  });
});

describe("the contract between the database functions and the screens", () => {
  const sql = readFileSync("supabase/migrations/20261206000100_workflow_documents_delivery.sql", "utf8");
  const raised = [...sql.matchAll(/raise exception '([a-z_]+): ([a-z_]+)'/g)].map((m) => ({ fn: m[1], reason: m[2] }));
  it("finds codes for each function family, so a rename cannot empty this check", () => {
    expect([...new Set(raised.map((r) => r.fn))].sort()).toEqual(["confirm_delivery", "register_upload", "remove_upload", "request_revision", "workflow"]);
  });
  it("handles every customer-side reason, and lists none the database never raises", () => {
    const fromSql = new Set(raised.filter((r) => r.fn !== "workflow").map((r) => r.reason));
    for (const r of fromSql) expect(CUSTOMER_REASONS as readonly string[], r).toContain(r);
    for (const r of CUSTOMER_REASONS) expect(fromSql, r).toContain(r);
  });
  it("has screen text for every customer reason and every screen-side rejection", () => {
    const rejections = getMessages().services.request.files.rejections as Record<string, string>;
    for (const r of [...CUSTOMER_REASONS, "no_file", "type_mismatch", "storage_failed", "no_confirmation", "unexpected"]) expect(rejections[r], r).toMatch(/\S/);
  });
  it("gives every staff-side code a plain message of its own", () => {
    const generic = staffErrorMessage(null);
    for (const r of raised.filter((x) => x.fn === "workflow")) {
      const key = staffErrorKey(`workflow: ${r.reason}`);
      expect(key, r.reason).toBe(`workflow.${r.reason}`);
      expect(staffErrorMessage(key), r.reason).not.toBe(generic);
    }
  });
  it("reads a reason out of a database message and ignores anything else", () => {
    expect(customerReasonFromMessage("register_upload: too_large")).toBe("too_large");
    expect(customerReasonFromMessage("confirm_delivery: not_delivered")).toBe("not_delivered");
    expect(customerReasonFromMessage("register_upload: made_up")).toBeNull();
    expect(customerReasonFromMessage("something else")).toBeNull();
  });
});

describe("the customer-side wrappers", () => {
  afterEach(() => vi.restoreAllMocks());
  it("pass exactly the arguments the functions expect and return what they give", async () => {
    const { client, calls } = rpcClient({
      register_upload: () => ({ data: DOC1 }), remove_upload: () => ({ data: `tickets/${TICKET}/x` }), request_revision: () => ({ data: 1 }),
      confirm_delivery: () => ({ data: "2026-12-08T10:00:00Z" }), revisions_allowed: () => ({ data: 3 }),
    });
    expect(await registerUpload(client, { customerId: "c1", ticketReference: "DH-1", fieldKey: "job_advert", path: "p", filename: "a.pdf", mime: "application/pdf", sizeBytes: 10, checksum: "ab" })).toBe(DOC1);
    expect(calls[0].args).toEqual({ p_customer_id: "c1", p_ticket_reference: "DH-1", p_field_key: "job_advert", p_storage_path: "p", p_filename: "a.pdf", p_mime: "application/pdf", p_size_bytes: 10, p_checksum: "ab" });
    expect(await removeUpload(client, { customerId: "c1", documentId: DOC1 })).toBe(`tickets/${TICKET}/x`);
    expect(await requestRevision(client, { customerId: "c1", ticketReference: "DH-1", note: "change it" })).toBe(1);
    expect(calls[2].args).toEqual({ p_customer_id: "c1", p_ticket_reference: "DH-1", p_note: "change it" });
    expect(await confirmDelivery(client, { customerId: "c1", ticketReference: "DH-1" })).toBe("2026-12-08T10:00:00Z");
    const { revisionsAllowed } = await import("@/lib/documents/db");
    expect(await revisionsAllowed(client, TICKET)).toBe(3);
  });
  it("turn a known refusal into a reason, and hide anything else, logging only the error code", async () => {
    const known = rpcClient({ register_upload: () => ({ error: { message: "register_upload: too_many_files" } }) }).client;
    await expect(registerUpload(known, { customerId: "c", ticketReference: "r", fieldKey: "f", path: "p", filename: "n", mime: "m", sizeBytes: 1, checksum: "c" })).rejects.toMatchObject({ reason: "too_many_files" });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const unknown = rpcClient({ confirm_delivery: () => ({ error: { message: 'duplicate key, Key (original_filename)=(Ada Obi CV.pdf)', code: "23505" } }) }).client;
    const err = await confirmDelivery(unknown, { customerId: "c", ticketReference: "r" }).catch((e) => e);
    expect(err).not.toBeInstanceOf(CustomerActionRejected);
    expect(err.message).toBe("confirm_delivery failed.");
    expect(log).toHaveBeenCalledWith("confirm_delivery failed", { code: "23505" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("Ada");
  });
});

describe("the staff-side wrappers", () => {
  afterEach(() => vi.restoreAllMocks());
  const detail = {
    ticket: { id: TICKET, reference: "DH-7K4M2", status: "in_progress", stage: "paid", is_test: false, service_slug: "cv-writing", assignee_id: null, language: "en",
      created_at: "2026-12-05T10:00:00Z", delivered_at: null, purge_due_at: null, revisions_used: 0, revisions_allowed: 2, paid_at: "2026-12-05T11:00:00Z", version_id: DOC1 },
    answers: { full_name: "Ada Test", years: 5, tags: ["a", "b"] }, sensitive_fields: ["referees"],
    documents: [{ id: DOC1, kind: "upload", field_key: "job_advert", filename: "advert.pdf", mime: "application/pdf", size_bytes: 500, created_at: "2026-12-05T10:05:00Z" }],
    events: [{ type: "upload_added", actor: "customer", at: "2026-12-05T10:05:00Z", payload: { field_key: "job_advert" } }],
  };
  it("read the work queue, one ticket, and the deletion tasks, and refuse a row of the wrong shape", async () => {
    const row = { ticket_reference: "DH-1", is_test: false, status: "in_progress", stage: "paid", service_slug: "cv-writing", assignee_id: null, assignee_name: null, created_at: "t", paid_at: null,
      delivered_at: null, purge_due_at: null, revisions_used: 0, revisions_allowed: 2, uploads: 1, deliverables: 0 };
    const task = { task_id: DOC1, ticket_reference: "DH-1", is_test: false, due_at: "t", assigned_staff_id: null, assigned_name: null, overdue: false };
    const { client } = rpcClient({ staff_work_queue: () => ({ data: [row] }), staff_ticket_detail: () => ({ data: detail }), staff_deletion_tasks: () => ({ data: [task] }) });
    expect(await loadWorkQueue(client)).toHaveLength(1);
    expect((await loadTicketDetail(client, "DH-7K4M2")).sensitive_fields).toEqual(["referees"]);
    expect(await loadDeletionTasks(client)).toHaveLength(1);
    const bad = rpcClient({ staff_work_queue: () => ({ data: [{ ...row, uploads: "1" }] }), staff_ticket_detail: () => ({ data: { ...detail, sensitive_fields: "referees" } }) }).client;
    await expect(loadWorkQueue(bad)).rejects.toThrow();
    await expect(loadTicketDetail(bad, "x")).rejects.toThrow();
  });
  it("send the arguments the functions expect", async () => {
    const { client, calls } = rpcClient({
      register_deliverable: () => ({ data: DOC1 }), remove_deliverable: () => ({ data: "tickets/x/y" }), attest_deletion: () => ({}),
      authorize_file_download: () => ({ data: [{ out_storage_path: "tickets/x/y", out_filename: "a.pdf", out_mime: "application/pdf" }] }),
      begin_delivery: () => ({ data: [{ out_delivery_id: DELIVERY, out_customer_email: "a@b.c", out_language: "en", out_ticket_reference: "DH-1", out_grace_days: 14,
        out_documents: [{ id: DOC1, path: "p", filename: "f.pdf", mime: "application/pdf", size_bytes: 3, checksum: "c" }] }] }),
      finish_delivery: (a) => ({ data: a.p_ok ? "2026-12-21T10:00:00Z" : null }),
    });
    expect(await registerDeliverable(client, { ticketId: TICKET, path: "p", filename: "f.pdf", mime: "application/pdf", sizeBytes: 3, checksum: "c" })).toBe(DOC1);
    expect(calls[0].args).toEqual({ p_ticket_id: TICKET, p_storage_path: "p", p_filename: "f.pdf", p_mime: "application/pdf", p_size_bytes: 3, p_checksum: "c" });
    expect(await removeDeliverable(client, DOC1)).toBe("tickets/x/y");
    expect(await authorizeDownload(client, DOC1)).toEqual({ path: "tickets/x/y", filename: "a.pdf", mime: "application/pdf" });
    expect((await beginDelivery(client, TICKET)).documents[0]).toEqual({ id: DOC1, path: "p", filename: "f.pdf", mime: "application/pdf", sizeBytes: 3, checksum: "c" });
    expect(await finishDelivery(client, { deliveryId: DELIVERY, staffId: "s", ok: true, providerMessageId: "m" })).toBe("2026-12-21T10:00:00Z");
    expect(await finishDelivery(client, { deliveryId: DELIVERY, staffId: "s", ok: false, error: "x" })).toBeNull();
    await attestDeletion(client, DOC1, null);
    expect(calls.at(-1)).toEqual({ fn: "attest_deletion", args: { p_task_id: DOC1, p_notes: null } });
  });
  it("carry a known refusal as a key and hide anything else, logging only the error code", async () => {
    const known = rpcClient({ begin_delivery: () => ({ error: { message: "workflow: no_deliverable" } }) }).client;
    const err = await beginDelivery(known, TICKET).catch((e) => e);
    expect(err).toBeInstanceOf(StaffDbError);
    expect(err.key).toBe("workflow.no_deliverable");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const unknown = rpcClient({ staff_ticket_detail: () => ({ error: { message: 'Key (answer)=(Ada Obi) exists', code: "23505" } }) }).client;
    expect((await loadTicketDetail(unknown, "x").catch((e) => e)).key).toBeNull();
    expect(log).toHaveBeenCalledWith("staff workflow call failed", { code: "23505" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("Ada");
  });
});
