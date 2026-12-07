import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryStorage } from "@/lib/files/storage";
import { StaffDbError } from "@/lib/staff/payments-db";

const order = vi.hoisted(() => ({ log: [] as string[], storage: null as unknown }));
vi.mock("@/lib/staff/context", () => ({ getStaffContext: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({ admin: true })) }));
vi.mock("@/lib/documents/db", () => ({ authorizeDownload: vi.fn() }));
vi.mock("@/lib/files/storage", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/files/storage")>()), createSupabaseStorage: vi.fn(() => order.storage) }));

import { GET } from "@/app/staff/files/[documentId]/route";
import { authorizeDownload } from "@/lib/documents/db";
import { getStaffContext } from "@/lib/staff/context";

const DOC = "33333333-3333-4333-8333-333333333333";
const call = (id: string) => GET(new Request("https://dh.test/x"), { params: Promise.resolve({ documentId: id }) });
const ready = { supabase: { staff: true }, state: { state: "ready", staff: { id: "s1", role: "operator", name: "A", email: "a@s.test" } } };
let mem: ReturnType<typeof createMemoryStorage>;

beforeEach(async () => {
  vi.clearAllMocks();
  order.log = [];
  mem = createMemoryStorage();
  const realGet = mem.get.bind(mem);
  mem.get = async (p) => { order.log.push("read"); return realGet(p); };
  order.storage = mem;
  await mem.put("tickets/t/f", new TextEncoder().encode("file body"), "application/pdf");
  vi.mocked(getStaffContext).mockResolvedValue(ready as never);
  vi.mocked(authorizeDownload).mockImplementation(async () => { order.log.push("authorize"); return { path: "tickets/t/f", filename: "Ada CV.pdf", mime: "application/pdf" }; });
});

describe("the staff file download", () => {
  it("sends the file as a private attachment, and authorises it (which audits it) before reading it", async () => {
    const res = await call(DOC);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("file body");
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toContain("attachment;");
    expect(res.headers.get("Content-Disposition")).toContain("Ada CV.pdf");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Length")).toBe("9");
    expect(order.log).toEqual(["authorize", "read"]);
    expect(vi.mocked(authorizeDownload).mock.calls[0]).toEqual([ready.supabase, DOC]);
  });
  it("refuses a caller who is not fully signed in as staff, without asking the database or storage", async () => {
    for (const state of ["anonymous", "not_staff", "needs_enrolment", "needs_verification"]) {
      vi.mocked(getStaffContext).mockResolvedValue({ supabase: {}, state: { state } } as never);
      expect((await call(DOC)).status).toBe(401);
    }
    expect(authorizeDownload).not.toHaveBeenCalled();
    expect(order.log).toEqual([]);
  });
  it("answers not found for an id that is not an id, without any lookup", async () => {
    expect((await call("../../etc/passwd")).status).toBe(404);
    expect(getStaffContext).not.toHaveBeenCalled();
  });
  it("never reads the file when the database refuses, and tells another operator's request apart from a missing file", async () => {
    vi.mocked(authorizeDownload).mockRejectedValueOnce(new StaffDbError("workflow.not_your_ticket"));
    expect((await call(DOC)).status).toBe(403);
    vi.mocked(authorizeDownload).mockRejectedValueOnce(new StaffDbError("workflow.document_not_found"));
    expect((await call(DOC)).status).toBe(404);
    vi.mocked(authorizeDownload).mockRejectedValueOnce(new Error("boom"));
    expect((await call(DOC)).status).toBe(404);
    expect(order.log).toEqual([]);
  });
  it("reports a storage failure as such, after the download was authorised", async () => {
    mem.failNext("get");
    const res = await call(DOC);
    expect(res.status).toBe(502);
    expect(await res.text()).not.toContain("tickets/");
  });
});
