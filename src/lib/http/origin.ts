import type { NextRequest } from "next/server";

/**
 * For routes that change something using the visitor's cookies. A browser sends the Origin header on every POST, so a
 * request that names another site is refused. A request with no Origin header (a script, a test) is not a browser form
 * from another site, so it is left to the sign-in check.
 */
export function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  return origin === null || origin === request.nextUrl.origin;
}
