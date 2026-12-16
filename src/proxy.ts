import { NextResponse, type NextRequest } from "next/server";
import { isProtectedPath } from "@/lib/auth/paths";
import { updateSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  const { response, user } = await updateSession(request);

  if (!user && isProtectedPath(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    const next = request.nextUrl.pathname + request.nextUrl.search;
    url.pathname = "/signin";
    url.search = "";
    url.searchParams.set("next", next);
    const redirect = NextResponse.redirect(url);
    // Keep any refreshed cookies and no-cache headers on the redirect.
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    response.headers.forEach((value, key) => {
      if (key === "cache-control" || key === "expires" || key === "pragma") redirect.headers.set(key, value);
    });
    return redirect;
  }

  return response;
}

export const config = {
  // The health check and the job route never need a sign-in session, so they skip the session refresh (and its cost).
  // So do the brand images and the app icons: every page asks for them, and none of them depends on who is signed in.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|brand/|api/health|api/jobs).*)"],
};
