import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryStorage } from "@/lib/files/storage";
import { MIME } from "@/lib/files/detect";

const storage = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/auth/customer", () => ({ getCurrentCustomer: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({ admin: true })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/files/storage", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/files/storage")>()), createSupabaseStorage: vi.fn(() => storage.current) }));
vi.mock("@/lib/services/ticket-service", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/services/ticket-service")>()), loadTicketService: vi.fn() }));
vi.mock("@/lib/documents/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/documents/db")>()),
  registerUpload: vi.fn(), removeUpload: vi.fn(), requestRevision: vi.fn(), confirmDelivery: vi.fn(),
}));

import { confirmDeliveryAction, removeUploadAction, requestRevisionAction, uploadFileAction } from "@/app/account/requests/[reference]/delivery-actions";
import { getCurrentCustomer } from "@/lib/auth/customer";
import { CustomerActionRejected, confirmDelivery, registerUpload, removeUpload, requestRevision } from "@/lib/documents/db";
import { loadTicketService } from "@/lib/services/ticket-service";
import { parseFormSchema } from "@/lib/services/form-schema";
import { revalidatePath } from "next/cache";

const TICKET = "11111111-1111-4111-8111-111111111111";
const DOC = "33333333-3333-4333-8333-333333333333";
const idle = { status: "idle" } as const;
const pdfBytes = () => Uint8Array.from(Array.from("%PDF-1.7 a small test document", (c) => c.charCodeAt(0)));

const form = parseFormSchema({
  version: 1,
  sections: [{ key: "s", fields: [
    { key: "job_advert", type: "file", accept: [MIME.pdf, MIME.png], maxFiles: 1, maxBytes: 1000 },
    { key: "full_name", type: "text" },
  ] }],
});
const service = { form, workflow: null, graceDays: 14, labels: { "field.job_advert": "Job advert" }, plainAnswers: {} };

function fd(entries: Record<string, string | File>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}
const file = (name = "My advert.pdf", type: string = MIME.pdf, bytes: Uint8Array = pdfBytes()) => new File([bytes as BlobPart], name, { type });
const ticketRow = (row: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) });
const signedIn = (row: unknown = { id: TICKET, service_version_id: "v1" }) =>
  vi.mocked(getCurrentCustomer).mockResolvedValue({ supabase: ticketRow(row), user: { id: "u1" }, customer: { id: "cust-session", is_test: false } } as never);

let mem: ReturnType<typeof createMemoryStorage>;
beforeEach(() => {
  vi.clearAllMocks();
  mem = createMemoryStorage();
  storage.current = mem;
  vi.mocked(loadTicketService).mockResolvedValue(service as never);
  vi.mocked(registerUpload).mockResolvedValue(DOC);
});

describe("a customer uploads a file", () => {
  const upload = (over: Record<string, string | File> = {}) => uploadFileAction(idle, fd({ reference: "DH-7K4M2", fieldKey: "job_advert", file: file(), ...over }));

  it("is refused before anything is read when the form is not right", async () => {
    expect(await upload({ reference: "bad ref!" })).toEqual({ status: "rejected", reason: "ticket_not_found" });
    expect(await upload({ file: "not a file" })).toEqual({ status: "rejected", reason: "no_file" });
    expect(await upload({ file: file("a.pdf", MIME.pdf, new Uint8Array()) })).toEqual({ status: "rejected", reason: "no_file" });
    expect(getCurrentCustomer).not.toHaveBeenCalled();
  });
  it("asks the customer to sign in again, and stops for a profile that is not ready or a ticket that is not theirs", async () => {
    vi.mocked(getCurrentCustomer).mockResolvedValue({ supabase: {}, user: null, customer: null } as never);
    expect(await upload()).toEqual({ status: "signin" });
    vi.mocked(getCurrentCustomer).mockResolvedValue({ supabase: {}, user: { id: "u" }, customer: null } as never);
    expect(await upload()).toEqual({ status: "rejected", reason: "customer_not_found" });
    signedIn(null);
    expect(await upload()).toEqual({ status: "rejected", reason: "ticket_not_found" });
    expect(mem.objects.size).toBe(0);
    expect(registerUpload).not.toHaveBeenCalled();
  });
  it("stores a good file under a random path, and records the session's customer, the detected type and the checksum", async () => {
    signedIn();
    const f = fd({ reference: "DH-7K4M2", fieldKey: "job_advert", file: file("../../My advert.pdf"), customerId: "someone-else", mime: "image/png" });
    expect(await uploadFileAction(idle, f)).toEqual({ status: "ok" });
    expect([...mem.objects.keys()]).toHaveLength(1);
    const [path] = [...mem.objects.keys()];
    expect(path).toMatch(new RegExp(`^tickets/${TICKET}/[0-9a-f-]{36}$`));
    expect(mem.objects.get(path)?.mime).toBe(MIME.pdf);
    const args = vi.mocked(registerUpload).mock.calls[0][1];
    expect(args).toMatchObject({ customerId: "cust-session", ticketReference: "DH-7K4M2", fieldKey: "job_advert", path, filename: "My advert.pdf", mime: MIME.pdf, sizeBytes: pdfBytes().length });
    expect(args.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(revalidatePath).toHaveBeenCalledWith("/account/requests/DH-7K4M2");
  });
  it("refuses a question the customer was not asked, and a file that fails its checks, storing nothing", async () => {
    signedIn();
    expect(await upload({ fieldKey: "full_name" })).toEqual({ status: "rejected", reason: "unknown_field" });
    expect(await upload({ fieldKey: "nope" })).toEqual({ status: "rejected", reason: "unknown_field" });
    expect(await upload({ file: file("a.gif", "image/gif", Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2])) })).toEqual({ status: "rejected", reason: "type_not_allowed" });
    expect(await upload({ file: file("a.pdf", MIME.pdf, Uint8Array.from(Array.from("just some text pretending", (c) => c.charCodeAt(0)))) })).toEqual({ status: "rejected", reason: "type_mismatch" });
    expect(await upload({ file: file("a.pdf", MIME.pdf, new Uint8Array(1001).fill(1)) })).toEqual({ status: "rejected", reason: "too_large" });
    expect(mem.objects.size).toBe(0);
    expect(registerUpload).not.toHaveBeenCalled();
  });
  it("reports a storage failure without recording anything", async () => {
    signedIn();
    mem.failNext("put");
    expect(await upload()).toEqual({ status: "rejected", reason: "storage_failed" });
    expect(registerUpload).not.toHaveBeenCalled();
  });
  it("removes the stored file again when the database refuses it, and reports the reason", async () => {
    signedIn();
    vi.mocked(registerUpload).mockRejectedValueOnce(new CustomerActionRejected("too_many_files"));
    expect(await upload()).toEqual({ status: "rejected", reason: "too_many_files" });
    expect(mem.objects.size).toBe(0);
    vi.mocked(registerUpload).mockRejectedValueOnce(new Error("boom"));
    expect(await upload()).toEqual({ status: "rejected", reason: "unexpected" });
    expect(mem.objects.size).toBe(0);
  });
});

describe("removing an upload, asking for a change, confirming", () => {
  it("removes the record and then the file, using the session's customer", async () => {
    signedIn();
    await mem.put("tickets/x/y", pdfBytes(), MIME.pdf);
    vi.mocked(removeUpload).mockResolvedValue("tickets/x/y");
    expect(await removeUploadAction(idle, fd({ reference: "DH-7K4M2", documentId: DOC, customerId: "other" }))).toEqual({ status: "ok" });
    expect(vi.mocked(removeUpload).mock.calls[0][1]).toEqual({ customerId: "cust-session", documentId: DOC });
    expect(mem.objects.size).toBe(0);
    vi.mocked(removeUpload).mockRejectedValueOnce(new CustomerActionRejected("uploads_closed"));
    expect(await removeUploadAction(idle, fd({ reference: "DH-7K4M2", documentId: DOC }))).toEqual({ status: "rejected", reason: "uploads_closed" });
    expect(await removeUploadAction(idle, fd({ reference: "DH-7K4M2", documentId: "not-a-uuid" }))).toEqual({ status: "rejected", reason: "document_not_found" });
  });
  it("still succeeds when the file could not be deleted, because the record is already gone", async () => {
    signedIn();
    vi.mocked(removeUpload).mockResolvedValue("tickets/x/y");
    mem.failNext("remove");
    expect(await removeUploadAction(idle, fd({ reference: "DH-7K4M2", documentId: DOC }))).toEqual({ status: "ok" });
  });
  it("sends a change request with a note of the right length, and reports a used-up allowance", async () => {
    signedIn();
    vi.mocked(requestRevision).mockResolvedValue(1);
    expect(await requestRevisionAction(idle, fd({ reference: "DH-7K4M2", note: "  Fix my dates  " }))).toEqual({ status: "ok" });
    expect(vi.mocked(requestRevision).mock.calls[0][1]).toEqual({ customerId: "cust-session", ticketReference: "DH-7K4M2", note: "Fix my dates" });
    expect(await requestRevisionAction(idle, fd({ reference: "DH-7K4M2", note: "no" }))).toEqual({ status: "rejected", reason: "invalid_note" });
    expect(await requestRevisionAction(idle, fd({ reference: "DH-7K4M2", note: "x".repeat(2001) }))).toEqual({ status: "rejected", reason: "invalid_note" });
    expect(requestRevision).toHaveBeenCalledTimes(1);
    vi.mocked(requestRevision).mockRejectedValueOnce(new CustomerActionRejected("revisions_used_up"));
    expect(await requestRevisionAction(idle, fd({ reference: "DH-7K4M2", note: "One more change" }))).toEqual({ status: "rejected", reason: "revisions_used_up" });
  });
  it("starts early deletion only when the customer ticks the box", async () => {
    signedIn();
    vi.mocked(confirmDelivery).mockResolvedValue("2026-12-08T10:00:00Z");
    expect(await confirmDeliveryAction(idle, fd({ reference: "DH-7K4M2" }))).toEqual({ status: "rejected", reason: "no_confirmation" });
    expect(await confirmDeliveryAction(idle, fd({ reference: "DH-7K4M2", saved: "off" }))).toEqual({ status: "rejected", reason: "no_confirmation" });
    expect(confirmDelivery).not.toHaveBeenCalled();
    expect(await confirmDeliveryAction(idle, fd({ reference: "DH-7K4M2", saved: "on", customerId: "other" }))).toEqual({ status: "ok" });
    expect(vi.mocked(confirmDelivery).mock.calls[0][1]).toEqual({ customerId: "cust-session", ticketReference: "DH-7K4M2" });
    vi.mocked(confirmDelivery).mockRejectedValueOnce(new CustomerActionRejected("not_delivered"));
    expect(await confirmDeliveryAction(idle, fd({ reference: "DH-7K4M2", saved: "on" }))).toEqual({ status: "rejected", reason: "not_delivered" });
  });
  it("requires a signed-in customer for each of them", async () => {
    vi.mocked(getCurrentCustomer).mockResolvedValue({ supabase: {}, user: null, customer: null } as never);
    expect(await removeUploadAction(idle, fd({ reference: "DH-7K4M2", documentId: DOC }))).toEqual({ status: "signin" });
    expect(await requestRevisionAction(idle, fd({ reference: "DH-7K4M2", note: "A real change" }))).toEqual({ status: "signin" });
    expect(await confirmDeliveryAction(idle, fd({ reference: "DH-7K4M2", saved: "on" }))).toEqual({ status: "signin" });
    expect(removeUpload).not.toHaveBeenCalled();
    expect(requestRevision).not.toHaveBeenCalled();
    expect(confirmDelivery).not.toHaveBeenCalled();
  });
});
