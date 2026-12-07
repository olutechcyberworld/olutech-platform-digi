import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryStorage } from "@/lib/files/storage";
import { MIME } from "@/lib/files/detect";
import { StaffDbError } from "@/lib/staff/payments-db";
import { z, ZodError } from "zod";
import { getEmailProvider } from "@/lib/email";
import { describeUnexpected } from "@/lib/staff/diagnostics";

const storage = vi.hoisted(() => ({ current: null as unknown }));
const rpc = vi.hoisted(() => ({ fn: null as unknown }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }) }));
vi.mock("@/lib/staff/context", () => ({ requireStaff: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({ rpc: (...a: unknown[]) => (rpc.fn as (...a: unknown[]) => unknown)(...a) })) }));
vi.mock("@/lib/files/storage", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/files/storage")>()), createSupabaseStorage: vi.fn(() => storage.current) }));
vi.mock("@/lib/env/public", () => ({ getPublicEnv: () => ({ NEXT_PUBLIC_SITE_URL: "https://dh.test" }) }));
vi.mock("@/lib/email", () => ({ getEmailProvider: vi.fn(() => ({ name: "fake", send: vi.fn() })) }));
vi.mock("@/lib/delivery/deliver", () => ({ deliverTicket: vi.fn() }));
vi.mock("@/lib/crypto/config", () => ({ getSensitiveCodec: vi.fn() }));
vi.mock("@/lib/documents/db", () => ({
  registerDeliverable: vi.fn(), removeDeliverable: vi.fn(), attestDeletion: vi.fn(), loadTicketDetail: vi.fn(),
}));

import { attestDeletionAction, removeDeliverableAction, revealPersonalDetailsAction, sendDeliveryAction, uploadDeliverableAction } from "@/app/staff/work/actions";
import { getSensitiveCodec } from "@/lib/crypto/config";
import { deliverTicket } from "@/lib/delivery/deliver";
import { attestDeletion, loadTicketDetail, registerDeliverable, removeDeliverable } from "@/lib/documents/db";
import { requireStaff } from "@/lib/staff/context";
import { staffErrorMessage } from "@/lib/staff/messages";
import { DELIVERY_PROBLEMS, FILE_PROBLEMS, REVEAL_REASONS } from "@/lib/staff/work-text";

const TICKET = "11111111-1111-4111-8111-111111111111";
const DOC = "33333333-3333-4333-8333-333333333333";
const TASK = "55555555-5555-4555-8555-555555555555";
const idle = { status: "idle" } as const;
const supabase = { who: "staff client" };
const staffUser = { id: "staff-1", role: "operator", name: "Ada", email: "a@s.test" };
const bytes = (s: string) => Uint8Array.from(Array.from(s, (c) => c.charCodeAt(0)));
const pdf = () => bytes("%PDF-1.7 the finished document");
const fd = (o: Record<string, string | File>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
const file = (name: string, type: string, content: Uint8Array = pdf()) => new File([content as BlobPart], name, { type });

let mem: ReturnType<typeof createMemoryStorage>;
beforeEach(() => {
  vi.clearAllMocks();
  mem = createMemoryStorage();
  storage.current = mem;
  vi.mocked(requireStaff).mockResolvedValue({ supabase, staff: staffUser } as never);
  rpc.fn = vi.fn(async () => ({ data: [], error: null }));
});

describe("every staff work action", () => {
  it("sends a caller who is not fully signed in away before reading or touching anything", async () => {
    vi.mocked(requireStaff).mockRejectedValue(new Error("REDIRECT /staff/mfa"));
    const calls = [
      uploadDeliverableAction(idle, fd({ reference: "DH-7K4M2", ticketId: TICKET, file: file("a.pdf", MIME.pdf) })),
      removeDeliverableAction(idle, fd({ reference: "DH-7K4M2", documentId: DOC })),
      sendDeliveryAction(idle, fd({ reference: "DH-7K4M2", ticketId: TICKET })),
      revealPersonalDetailsAction(idle, fd({ reference: "DH-7K4M2", reason: REVEAL_REASONS[0] })),
      attestDeletionAction(idle, fd({ taskId: TASK })),
    ];
    for (const c of calls) await expect(c).rejects.toThrow("REDIRECT /staff/mfa");
    expect(registerDeliverable).not.toHaveBeenCalled();
    expect(removeDeliverable).not.toHaveBeenCalled();
    expect(deliverTicket).not.toHaveBeenCalled();
    expect(loadTicketDetail).not.toHaveBeenCalled();
    expect(attestDeletion).not.toHaveBeenCalled();
    expect(rpc.fn).not.toHaveBeenCalled();
    expect(mem.objects.size).toBe(0);
  });
});

describe("adding a deliverable", () => {
  const add = (o: Record<string, string | File> = {}) => uploadDeliverableAction(idle, fd({ reference: "DH-7K4M2", ticketId: TICKET, file: file("Ada CV.pdf", MIME.pdf), ...o }));
  it("stores a good file under a random path and records it through the staff member's own client", async () => {
    vi.mocked(registerDeliverable).mockResolvedValue(DOC);
    await expect(add()).rejects.toThrow("REDIRECT /staff/work/DH-7K4M2?done=uploaded");
    const [path] = [...mem.objects.keys()];
    expect(path).toMatch(new RegExp(`^tickets/${TICKET}/[0-9a-f-]{36}$`));
    expect(vi.mocked(registerDeliverable).mock.calls[0][0]).toBe(supabase);
    expect(vi.mocked(registerDeliverable).mock.calls[0][1]).toMatchObject({ ticketId: TICKET, path, filename: "Ada CV.pdf", mime: MIME.pdf, sizeBytes: pdf().length });
  });
  it("refuses a bad form, a wrong type, a lying file and a file over 15 MB, storing nothing", async () => {
    expect(await add({ reference: "no way" })).toMatchObject({ status: "error" });
    expect(await add({ ticketId: "nope" })).toMatchObject({ status: "error" });
    expect(await add({ file: "text" })).toMatchObject({ status: "error", message: "Choose a file first." });
    expect(await add({ file: file("a.png", MIME.png, Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2])) })).toEqual({ status: "error", message: FILE_PROBLEMS.type_not_allowed });
    expect(await add({ file: file("a.pdf", MIME.pdf, bytes("only some text here, not a pdf")) })).toEqual({ status: "error", message: FILE_PROBLEMS.type_mismatch });
    expect(await add({ file: file("a.pdf", MIME.pdf, new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, ...new Array(15 * 1024 * 1024).fill(1)])) })).toEqual({ status: "error", message: FILE_PROBLEMS.too_large });
    expect(mem.objects.size).toBe(0);
    expect(registerDeliverable).not.toHaveBeenCalled();
  });
  it("removes the stored file again when the database refuses it, and says why in plain words", async () => {
    vi.mocked(registerDeliverable).mockRejectedValue(new StaffDbError("workflow.attachments_too_large"));
    expect(await add()).toEqual({ status: "error", message: staffErrorMessage("workflow.attachments_too_large") });
    expect(mem.objects.size).toBe(0);
    mem.failNext("put");
    expect(await add()).toMatchObject({ status: "error" });
    expect(registerDeliverable).toHaveBeenCalledTimes(1);
  });
  it("removes a deliverable's record and then its file", async () => {
    await mem.put("tickets/x/y", pdf(), MIME.pdf);
    vi.mocked(removeDeliverable).mockResolvedValue("tickets/x/y");
    await expect(removeDeliverableAction(idle, fd({ reference: "DH-7K4M2", documentId: DOC }))).rejects.toThrow("done=removed");
    expect(mem.objects.size).toBe(0);
    vi.mocked(removeDeliverable).mockRejectedValue(new StaffDbError("workflow.not_in_work"));
    expect(await removeDeliverableAction(idle, fd({ reference: "DH-7K4M2", documentId: DOC }))).toEqual({ status: "error", message: staffErrorMessage("workflow.not_in_work") });
    expect(await removeDeliverableAction(idle, fd({ reference: "DH-7K4M2", documentId: "bad" }))).toMatchObject({ status: "error" });
  });
});

describe("sending to the customer", () => {
  const send = () => sendDeliveryAction(idle, fd({ reference: "DH-7K4M2", ticketId: TICKET }));
  it("hands the staff member's client, id and the site address to the delivery, and shows the outcome", async () => {
    vi.mocked(deliverTicket).mockResolvedValue({ ok: true, purgeDueAt: "2026-12-21T10:00:00Z" });
    await expect(send()).rejects.toThrow("REDIRECT /staff/work/DH-7K4M2?done=sent");
    const [deps, ticketId] = vi.mocked(deliverTicket).mock.calls[0];
    expect(ticketId).toBe(TICKET);
    expect(deps).toMatchObject({ staff: supabase, staffId: "staff-1", siteUrl: "https://dh.test" });
  });
  it("says plainly that email is not set up, before touching the database, and logs which settings are wrong but not their values", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getEmailProvider).mockImplementationOnce(() => { throw new Error("Invalid or missing email settings: EMAIL_FROM. See .env.example."); });
    const result = await send();
    expect(result).toMatchObject({ status: "error" });
    expect((result as { message: string }).message).toContain("Email is not set up");
    expect((result as { message: string }).message).toContain("EMAIL_FROM");
    expect(deliverTicket).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("email is not set up:", "Invalid or missing email settings: EMAIL_FROM. See .env.example.");
    log.mockRestore();
  });
  it("logs the kind of an unplanned failure, and the names of fields for a wrongly shaped answer, never any value", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let zodError: ZodError | undefined;
    try { z.object({ out_language: z.string() }).parse({ out_language: "Ada Obi's private value" }); z.object({ out_language: z.string() }).parse({ out_language: 5 }); } catch (e) { zodError = e as ZodError; }
    vi.mocked(deliverTicket).mockRejectedValueOnce(zodError);
    expect(await send()).toEqual({ status: "error", message: staffErrorMessage(null) });
    expect(log).toHaveBeenCalledWith("staff action failed unexpectedly", { kind: "unexpected_shape", paths: ["out_language"] });
    vi.mocked(deliverTicket).mockRejectedValueOnce(new TypeError("a message that might quote Ada Obi"));
    await send();
    expect(log).toHaveBeenLastCalledWith("staff action failed unexpectedly", { kind: "error", name: "TypeError" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("Ada");
    log.mockRestore();
  });
  it("describes unexpected failures without their messages", () => {
    expect(describeUnexpected(new RangeError("secret Ada"))).toEqual({ kind: "error", name: "RangeError" });
    expect(describeUnexpected("a string")).toEqual({ kind: "string" });
    expect(describeUnexpected(undefined)).toEqual({ kind: "undefined" });
  });
  it("shows a plain message for each way a send can fail, and for a database refusal", async () => {
    for (const error of ["checksum_mismatch", "file_unreadable", "attachments_too_large", "send_failed", "not_recorded"] as const) {
      vi.mocked(deliverTicket).mockResolvedValueOnce({ ok: false, error, retryable: true });
      expect(await send()).toEqual({ status: "error", message: DELIVERY_PROBLEMS[error] });
    }
    vi.mocked(deliverTicket).mockRejectedValueOnce(new StaffDbError("workflow.no_verified_email"));
    expect(await send()).toEqual({ status: "error", message: staffErrorMessage("workflow.no_verified_email") });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(deliverTicket).mockRejectedValueOnce(new Error("boom"));
    expect(await send()).toEqual({ status: "error", message: staffErrorMessage(null) });
    quiet.mockRestore();
    expect(await sendDeliveryAction(idle, fd({ reference: "DH-7K4M2", ticketId: "bad" }))).toMatchObject({ status: "error" });
  });
});

describe("revealing a customer's personal details", () => {
  const reveal = (o: Record<string, string> = {}) => revealPersonalDetailsAction(idle, fd({ reference: "DH-7K4M2", reason: REVEAL_REASONS[0], ...o }));
  const row = { field_key: "referees", ciphertext: "\\xdeadbeef", key_id: "k1" };

  it("needs a reason from the list, and a real reference", async () => {
    expect(await reveal({ reason: "" })).toMatchObject({ status: "error" });
    expect(await reveal({ reason: "because I am curious" })).toMatchObject({ status: "error" });
    expect(await reveal({ reference: "no way" })).toMatchObject({ status: "error" });
    expect(loadTicketDetail).not.toHaveBeenCalled();
    expect(rpc.fn).not.toHaveBeenCalled();
  });
  it("never reaches the encrypted data when the access check refuses, so another operator's ticket stays closed", async () => {
    vi.mocked(loadTicketDetail).mockRejectedValue(new StaffDbError("workflow.not_your_ticket"));
    expect(await reveal()).toEqual({ status: "error", message: staffErrorMessage("workflow.not_your_ticket") });
    expect(rpc.fn).not.toHaveBeenCalled();
    expect(getSensitiveCodec).not.toHaveBeenCalled();
  });
  it("reads through the logged function with the ticket, the staff member and the reason, then shows the decrypted values", async () => {
    vi.mocked(loadTicketDetail).mockResolvedValue({ ticket: { id: TICKET } } as never);
    rpc.fn = vi.fn(async () => ({ data: [row], error: null }));
    const decrypt = vi.fn(async () => ["Mr A", "Mrs B"]);
    vi.mocked(getSensitiveCodec).mockReturnValue({ decrypt } as never);
    expect(await reveal({ reason: REVEAL_REASONS[1] })).toEqual({ status: "ok", fields: [{ key: "referees", value: ["Mr A", "Mrs B"] }] });
    expect(vi.mocked(loadTicketDetail).mock.calls[0]).toEqual([supabase, "DH-7K4M2"]);
    expect(rpc.fn).toHaveBeenCalledWith("read_sensitive_answers", { p_ticket_id: TICKET, p_actor_staff_id: "staff-1", p_reason: REVEAL_REASONS[1] });
    expect(decrypt).toHaveBeenCalledWith({ ticketId: TICKET, fieldKey: "referees", ciphertext: expect.any(Uint8Array), keyId: "k1" });
  });
  it("shows a generic message, with no detail, when reading or decrypting fails", async () => {
    vi.mocked(loadTicketDetail).mockResolvedValue({ ticket: { id: TICKET } } as never);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.fn = vi.fn(async () => ({ data: null, error: { message: "secret detail Ada Obi", code: "XX000" } }));
    const read = await reveal();
    expect(read).toMatchObject({ status: "error" });
    rpc.fn = vi.fn(async () => ({ data: [row], error: null }));
    vi.mocked(getSensitiveCodec).mockReturnValue({ decrypt: async () => { throw new Error("bad tag for Ada Obi"); } } as never);
    const dec = await reveal();
    expect(dec).toMatchObject({ status: "error" });
    expect(JSON.stringify([read, dec, log.mock.calls])).not.toContain("Ada");
    log.mockRestore();
  });
});

describe("signing off a deletion task", () => {
  it("passes the task and an optional note, and shows a refusal in plain words", async () => {
    await expect(attestDeletionAction(idle, fd({ taskId: TASK, notes: "  Folder cleared  " }))).rejects.toThrow("REDIRECT /staff/work?done=attested");
    expect(vi.mocked(attestDeletion).mock.calls[0]).toEqual([supabase, TASK, "Folder cleared"]);
    await expect(attestDeletionAction(idle, fd({ taskId: TASK }))).rejects.toThrow("done=attested");
    expect(vi.mocked(attestDeletion).mock.calls[1]).toEqual([supabase, TASK, null]);
    vi.mocked(attestDeletion).mockRejectedValue(new StaffDbError("workflow.task_closed"));
    expect(await attestDeletionAction(idle, fd({ taskId: TASK }))).toEqual({ status: "error", message: staffErrorMessage("workflow.task_closed") });
    expect(await attestDeletionAction(idle, fd({ taskId: "bad" }))).toMatchObject({ status: "error" });
  });
});
