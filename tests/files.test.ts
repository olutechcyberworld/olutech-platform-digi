import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { maskEmail } from "@/lib/delivery/mask";
import { sha256Hex } from "@/lib/files/checksum";
import { checkFile, detectMime, MIME } from "@/lib/files/detect";
import { describeAccept, formatBytes } from "@/lib/files/format";
import { contentDisposition, sanitizeFilename } from "@/lib/files/names";
import { createMemoryStorage, newObjectPath, StorageFailure } from "@/lib/files/storage";
import { fileQuestions } from "@/lib/services/ticket-service";
import { parseFormSchema } from "@/lib/services/form-schema";

const bytes = (...parts: (number[] | string)[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? Array.from(p, (c) => c.charCodeAt(0)) : p)));
const pdf = () => bytes("%PDF-1.7\n", "1 0 obj << >> endobj");
const png = () => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "........");
const jpeg = () => bytes([0xff, 0xd8, 0xff, 0xe0], "JFIF....");
const doc = () => bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], "........");
const docx = () => bytes([0x50, 0x4b, 0x03, 0x04], "....word/document.xml....");

describe("what a file really is", () => {
  it("recognises each accepted type by its first bytes", () => {
    expect(detectMime(pdf())).toBe(MIME.pdf);
    expect(detectMime(png())).toBe(MIME.png);
    expect(detectMime(jpeg())).toBe(MIME.jpeg);
    expect(detectMime(doc())).toBe(MIME.doc);
    expect(detectMime(docx())).toBe(MIME.docx);
  });
  it("tolerates a little padding before a PDF but not a lot", () => {
    expect(detectMime(bytes("  \n  ", "%PDF-1.4 ......"))).toBe(MIME.pdf);
    expect(detectMime(bytes("x".repeat(1100), "%PDF-1.4 ......"))).toBeNull();
  });
  it("refuses everything else: plain text, scripts, executables, other zips, short files", () => {
    expect(detectMime(bytes("hello world, this is only text"))).toBeNull();
    expect(detectMime(bytes("<script>alert(1)</script>"))).toBeNull();
    expect(detectMime(bytes([0x4d, 0x5a, 0x90, 0x00], "........"))).toBeNull(); // Windows executable
    expect(detectMime(bytes([0x50, 0x4b, 0x03, 0x04], "........plain zip with no word part"))).toBeNull();
    expect(detectMime(bytes([0x25, 0x50]))).toBeNull();
    expect(detectMime(new Uint8Array())).toBeNull();
  });
});

describe("checking a file before it is stored", () => {
  const accept = [MIME.pdf, MIME.png];
  it("accepts a file that is what it says, is allowed and fits", () => {
    expect(checkFile({ declaredMime: MIME.pdf, bytes: pdf(), accept, maxBytes: 1000 })).toEqual({ ok: true, mime: MIME.pdf });
  });
  it("refuses an empty file, one over the limit, a type not allowed, and a file that lies about its type", () => {
    expect(checkFile({ declaredMime: MIME.pdf, bytes: new Uint8Array(), accept, maxBytes: 1000 })).toEqual({ ok: false, code: "empty_file" });
    expect(checkFile({ declaredMime: MIME.pdf, bytes: pdf(), accept, maxBytes: 5 })).toEqual({ ok: false, code: "too_large" });
    expect(checkFile({ declaredMime: MIME.jpeg, bytes: jpeg(), accept, maxBytes: 1000 })).toEqual({ ok: false, code: "type_not_allowed" });
    expect(checkFile({ declaredMime: MIME.pdf, bytes: png(), accept, maxBytes: 1000 })).toEqual({ ok: false, code: "type_mismatch" });
    expect(checkFile({ declaredMime: MIME.pdf, bytes: bytes("not a pdf at all, just text"), accept, maxBytes: 1000 })).toEqual({ ok: false, code: "type_mismatch" });
    expect(checkFile({ declaredMime: "", bytes: pdf(), accept, maxBytes: 1000 })).toEqual({ ok: false, code: "type_not_allowed" });
  });
});

describe("file names and headers", () => {
  it("keeps only the file name, without folders, control characters or hidden-file dots", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("C:\\Users\\Ada\\My CV.pdf")).toBe("My CV.pdf");
    expect(sanitizeFilename("a\u0000b\u001fc.pdf")).toBe("abc.pdf");
    expect(sanitizeFilename('he said "hi" <x>.pdf')).toBe("he said hi x.pdf");
    expect(sanitizeFilename("..hidden.docx")).toBe("hidden.docx");
    expect(sanitizeFilename("   ")).toBe("file");
    expect(sanitizeFilename("")).toBe("file");
    expect(sanitizeFilename("Ọlá Àdùnní CV.pdf")).toBe("Ọlá Àdùnní CV.pdf");
  });
  it("bounds a long name and keeps its extension", () => {
    const out = sanitizeFilename("x".repeat(500) + ".pdf");
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out.endsWith(".pdf")).toBe(true);
  });
  it("builds a download header that survives any name", () => {
    expect(contentDisposition("Ada CV.pdf")).toBe(`attachment; filename="Ada CV.pdf"; filename*=UTF-8''Ada%20CV.pdf`);
    const odd = contentDisposition('Ọlá "x"\r\nSet-Cookie: a=b.pdf');
    expect(odd).not.toMatch(/[\r\n]/);
    expect(odd.startsWith("attachment; ")).toBe(true);
    expect(odd.split(";")[1]).not.toContain('"x"');
  });
  it("describes accepted types and sizes for people", () => {
    expect(describeAccept([MIME.pdf, MIME.doc, MIME.docx, MIME.jpeg, MIME.png])).toBe("PDF, Word, JPEG or PNG");
    expect(describeAccept([MIME.pdf])).toBe("PDF");
    expect(describeAccept([])).toBe("");
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(2048)).toBe("2 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5 MB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });
  it("masks an email address", () => {
    expect(maskEmail("ada.obi@example.com")).toBe("a***@example.com");
    expect(maskEmail("x@y.z")).toBe("x***@y.z");
    expect(maskEmail("")).toBeNull();
    expect(maskEmail(null)).toBeNull();
    expect(maskEmail("no-at-sign")).toBeNull();
    expect(maskEmail("@x.com")).toBeNull();
  });
});

describe("checksums and storage paths", () => {
  it("computes SHA-256", async () => {
    expect(await sha256Hex(bytes("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await sha256Hex(new Uint8Array())).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
  it("makes the path shape the database insists on, and never puts a file name in it", () => {
    const sql = readFileSync("supabase/migrations/20261206000100_workflow_documents_delivery.sql", "utf8");
    expect(sql).toContain("'^tickets/' || t.id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'");
    const ticket = "11111111-1111-4111-8111-111111111111";
    const path = newObjectPath(ticket);
    expect(path).toMatch(new RegExp(`^tickets/${ticket}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`));
    expect(newObjectPath(ticket)).not.toBe(path);
  });
  it("stores, reads and removes in memory, refuses to overwrite, and can be told to fail", async () => {
    const s = createMemoryStorage();
    await s.put("a", bytes("one"), "application/pdf");
    await expect(s.put("a", bytes("two"), "application/pdf")).rejects.toBeInstanceOf(StorageFailure);
    expect(await s.get("a")).toEqual(bytes("one"));
    await s.remove(["a", "missing"]);
    await expect(s.get("a")).rejects.toBeInstanceOf(StorageFailure);
    s.failNext("put");
    await expect(s.put("b", bytes("x"), "x")).rejects.toThrow("put failed");
    await s.put("b", bytes("x"), "x");
  });
});

describe("the file questions a customer is asked", () => {
  const def = JSON.parse(readFileSync("config/services/cv.v1.json", "utf8"));
  const form = parseFormSchema(def.formSchema);
  const labels = def.translations.en.labels as Record<string, string>;
  const keys = (answers: Record<string, unknown>) => fileQuestions(form, answers as never, labels).map((q) => q.key);
  it("asks for the job advert and an existing CV, both optional, to everyone", () => {
    const qs = fileQuestions(form, {}, labels);
    expect(qs.map((q) => q.key)).toEqual(["job_advert", "existing_cv"]);
    expect(qs.every((q) => !q.required && q.maxFiles === 1 && q.maxBytes === 5 * 1024 * 1024)).toBe(true);
    expect(qs[0].label).toBe(labels["field.job_advert"]);
  });
  it("asks for a passport photo, required, only to those who chose to include one", () => {
    expect(keys({ personal_fields: ["date_of_birth"] })).not.toContain("passport_photo");
    const withPhoto = fileQuestions(form, { personal_fields: ["passport_photo"] } as never, labels).find((q) => q.key === "passport_photo");
    expect(withPhoto).toMatchObject({ required: true, maxBytes: 2 * 1024 * 1024, accept: [MIME.jpeg, MIME.png] });
  });
  it("accepts Word documents for the existing CV but not images", () => {
    const cv = fileQuestions(form, {}, labels).find((q) => q.key === "existing_cv")!;
    expect(cv.accept).toContain(MIME.docx);
    expect(cv.accept).not.toContain(MIME.png);
  });
});
