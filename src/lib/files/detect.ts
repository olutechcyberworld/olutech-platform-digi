/**
 * Looks at the first bytes of a file to say what it really is, so a file renamed to look like a PDF is not stored as one.
 * This is a type check, not a virus scan: no scanning is done yet (an open item).
 */
export const MIME = {
  pdf: "application/pdf",
  jpeg: "image/jpeg",
  png: "image/png",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;
export type DetectedMime = (typeof MIME)[keyof typeof MIME];

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);

function contains(haystack: Uint8Array, needle: string): boolean {
  const n = Array.from(needle, (c) => c.charCodeAt(0));
  outer: for (let i = 0; i + n.length <= haystack.length; i += 1) {
    for (let j = 0; j < n.length; j += 1) if (haystack[i + j] !== n[j]) continue outer;
    return true;
  }
  return false;
}

export function detectMime(bytes: Uint8Array): DetectedMime | null {
  if (bytes.length < 8) return null;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return MIME.jpeg;
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return MIME.png;
  // A PDF announces itself near the start; some writers put a few bytes of padding first.
  if (contains(bytes.subarray(0, 1024), "%PDF-")) return MIME.pdf;
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return MIME.doc;
  // A .docx is a zip archive holding word/document.xml. Any other zip is refused.
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) && contains(bytes, "word/document.xml")) return MIME.docx;
  return null;
}

export type UploadCheck = { ok: true; mime: DetectedMime } | { ok: false; code: "empty_file" | "too_large" | "type_not_allowed" | "type_mismatch" };

/** What a file must satisfy before it is stored: not empty, within the limit, an allowed type, and really that type. */
export function checkFile(input: { declaredMime: string; bytes: Uint8Array; accept: readonly string[]; maxBytes: number }): UploadCheck {
  if (input.bytes.length === 0) return { ok: false, code: "empty_file" };
  if (input.bytes.length > input.maxBytes) return { ok: false, code: "too_large" };
  if (!input.accept.includes(input.declaredMime)) return { ok: false, code: "type_not_allowed" };
  const detected = detectMime(input.bytes);
  if (detected !== input.declaredMime) return { ok: false, code: "type_mismatch" };
  return { ok: true, mime: detected };
}
