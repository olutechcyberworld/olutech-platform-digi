import type { SupabaseClient } from "@supabase/supabase-js";

/** Where customer and deliverable files live. Private, reached only by the server layer (Section 12). */
export interface FileStorage {
  put(path: string, bytes: Uint8Array, mime: string): Promise<void>;
  get(path: string): Promise<Uint8Array>;
  remove(paths: string[]): Promise<void>;
}

export const BUCKET = "ticket-files";

/** The path the database functions require: tickets/<ticket id>/<random id>. The name is never part of the path. */
export function newObjectPath(ticketId: string): string {
  return `tickets/${ticketId}/${crypto.randomUUID()}`;
}

export class StorageFailure extends Error {
  constructor(readonly operation: "put" | "get" | "remove") {
    super(`File storage ${operation} failed.`);
    this.name = "StorageFailure";
  }
}

/** Server code only: pass the admin client. */
export function createSupabaseStorage(client: SupabaseClient): FileStorage {
  const bucket = () => client.storage.from(BUCKET);
  return {
    async put(path, bytes, mime) {
      const { error } = await bucket().upload(path, bytes, { contentType: mime, upsert: false });
      if (error) throw new StorageFailure("put");
    },
    async get(path) {
      const { data, error } = await bucket().download(path);
      if (error || !data) throw new StorageFailure("get");
      return new Uint8Array(await data.arrayBuffer());
    },
    async remove(paths) {
      if (paths.length === 0) return;
      const { error } = await bucket().remove(paths);
      if (error) throw new StorageFailure("remove");
    },
  };
}

export function createMemoryStorage(): FileStorage & { objects: Map<string, { bytes: Uint8Array; mime: string }>; failNext: (op: "put" | "get" | "remove") => void } {
  const objects = new Map<string, { bytes: Uint8Array; mime: string }>();
  let fail: "put" | "get" | "remove" | null = null;
  const check = (op: "put" | "get" | "remove") => { if (fail === op) { fail = null; throw new StorageFailure(op); } };
  return {
    objects,
    failNext: (op) => { fail = op; },
    async put(path, bytes, mime) { check("put"); if (objects.has(path)) throw new StorageFailure("put"); objects.set(path, { bytes, mime }); },
    async get(path) { check("get"); const o = objects.get(path); if (!o) throw new StorageFailure("get"); return o.bytes; },
    async remove(paths) { check("remove"); for (const p of paths) objects.delete(p); },
  };
}
