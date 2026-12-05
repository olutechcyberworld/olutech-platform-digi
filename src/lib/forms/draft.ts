/**
 * A request begun before sign-in is held in the visitor's own browser, never on the server, and carried across the sign-in
 * (specification Section 5). It lives in sessionStorage, not localStorage, so it disappears when the tab is closed and
 * personal details are not left on a shared computer. It expires after two hours either way.
 */
export const DRAFT_TTL_MS = 2 * 60 * 60 * 1000;
const PREFIX = "dh:draft:";

export type Draft = {
  v: 1;
  savedAt: number;
  slug: string;
  /** Made once when the form first opens and kept for the whole draft, so Submit is safe to press twice. */
  submissionToken: string;
  values: Record<string, unknown>;
  touched: string[];
};

type Writable = Pick<Storage, "setItem">;
type Readable = Pick<Storage, "getItem" | "removeItem">;

export const draftKey = (slug: string) => `${PREFIX}${slug}`;

export function saveDraft(storage: Writable, draft: Omit<Draft, "v" | "savedAt">, now: number = Date.now()): void {
  try {
    storage.setItem(draftKey(draft.slug), JSON.stringify({ ...draft, v: 1, savedAt: now } satisfies Draft));
  } catch {
    // Storage can be full or blocked (private browsing). The form still works; the draft just is not kept.
  }
}

export function loadDraft(storage: Readable, slug: string, now: number = Date.now()): Draft | null {
  try {
    const raw = storage.getItem(draftKey(slug));
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<Draft>;
    const valid =
      d.v === 1 && d.slug === slug && typeof d.savedAt === "number" && typeof d.submissionToken === "string" &&
      /^[A-Za-z0-9_-]{8,100}$/.test(d.submissionToken) && typeof d.values === "object" && d.values !== null && !Array.isArray(d.values) &&
      Array.isArray(d.touched) && d.touched.every((k) => typeof k === "string");
    if (!valid || now - (d.savedAt as number) > DRAFT_TTL_MS || (d.savedAt as number) > now + 60_000) {
      storage.removeItem(draftKey(slug));
      return null;
    }
    return d as Draft;
  } catch {
    return null;
  }
}

export function clearDraft(storage: Pick<Storage, "removeItem">, slug: string): void {
  try {
    storage.removeItem(draftKey(slug));
  } catch {
    // Nothing to do.
  }
}
