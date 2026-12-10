import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getPublicEnv } from "@/lib/env/public";

/** For server components and server actions. Create a new client for every request. */
export async function createClient(options?: { headers?: Record<string, string> }) {
  const env = getPublicEnv();
  const cookieStore = await cookies();
  return createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    // Extra headers go with every request this client makes (used for the staff proof).
    ...(options?.headers ? { global: { headers: options.headers } } : {}),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server components cannot set cookies. The proxy refreshes the session, so this is safe to ignore.
        }
      },
    },
  });
}
