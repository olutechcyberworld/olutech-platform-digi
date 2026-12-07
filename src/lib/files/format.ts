import { MIME } from "./detect";

const NAMES: Record<string, string> = {
  [MIME.pdf]: "PDF", [MIME.doc]: "Word", [MIME.docx]: "Word", [MIME.jpeg]: "JPEG", [MIME.png]: "PNG",
};

/** "PDF, Word or JPEG" for a list of accepted types, each family named once. */
export function describeAccept(accept: readonly string[]): string {
  const names = [...new Set(accept.map((a) => NAMES[a] ?? a))];
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) === 0 ? 0 : 1)} MB`;
}
