import "server-only";
import { parseServerEnv, type ServerEnv } from "./server-schema";

/** Importing this file from browser code is a build error. Call it only inside server code. */
export function getServerEnv(): ServerEnv {
  return parseServerEnv({ SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY });
}
