import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * The one way server components read who is signed in.
 *
 * `connection()` makes rendering wait for a real request before anything below it runs. Checking a
 * session compares token expiry with the current time, which Next.js refuses to do while it is
 * prerendering a page. That matters only when Cache Components is on (it is off for Cloudflare), but
 * keeping the call means re-enabling it later cannot reintroduce the error. Call this inside a <Suspense> boundary.
 */
export async function getSessionUser() {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user };
}
