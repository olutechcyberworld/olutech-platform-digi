import { createServerClient } from "@supabase/ssr";
import type { NextRequest, NextResponse } from "next/server";
import { getPublicEnv } from "@/lib/env/public";

/**
 * For route handlers that sign a customer in or out. Cookies and no-cache headers are written
 * onto the response that the handler will return, so the redirect carries the new session.
 */
export function createRouteClient(request: NextRequest, response: NextResponse, options?: { headers?: Record<string, string> }) {
  const env = getPublicEnv();
  return createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    // Extra headers go with every request this client makes (used for the staff proof).
    ...(options?.headers ? { global: { headers: options.headers } } : {}),
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });
}
