import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/auth/paths";
import { createRouteClient } from "@/lib/supabase/route";

/** Google sign-in returns here with a one-time code, which is exchanged for the customer's session. */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));
  const failed = () => NextResponse.redirect(new URL("/signin?error=callback", request.url));

  if (!code) return failed();

  const response = NextResponse.redirect(new URL(next, request.url));
  const supabase = createRouteClient(request, response);
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return failed();
  return response;
}
