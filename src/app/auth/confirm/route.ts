import { NextResponse, type NextRequest } from "next/server";
import { renderConfirmPage } from "@/lib/auth/confirm-page";
import { getPublicEnv } from "@/lib/env/public";
import { createRouteClient } from "@/lib/supabase/route";

// Emailed sign-in links. Disabled until NEXT_PUBLIC_ENABLE_EMAIL_LINK is "true", which needs a sending domain.
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,256}$/;
const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

function disabled() {
  return getPublicEnv().NEXT_PUBLIC_ENABLE_EMAIL_LINK !== "true";
}

/** Step 1: show a button. Nothing is consumed until the customer presses it. */
export async function GET(request: NextRequest) {
  if (disabled()) return new NextResponse("Not found", { status: 404 });
  const tokenHash = request.nextUrl.searchParams.get("token_hash") ?? "";
  if (!TOKEN_PATTERN.test(tokenHash)) {
    return NextResponse.redirect(new URL("/signin?error=callback", request.url));
  }
  return new NextResponse(renderConfirmPage(tokenHash, "email"), {
    headers: { "Content-Type": "text/html; charset=utf-8", ...noStore },
  });
}

/** Step 2: the button posts here, and the one-time token is exchanged for a session. */
export async function POST(request: NextRequest) {
  if (disabled()) return new NextResponse("Not found", { status: 404 });
  const form = await request.formData();
  const tokenHash = String(form.get("token_hash") ?? "");
  if (!TOKEN_PATTERN.test(tokenHash)) {
    return NextResponse.redirect(new URL("/signin?error=callback", request.url), 303);
  }
  const response = NextResponse.redirect(new URL("/account", request.url), 303);
  const supabase = createRouteClient(request, response);
  const { error } = await supabase.auth.verifyOtp({ type: "email", token_hash: tokenHash });
  if (error) return NextResponse.redirect(new URL("/signin?error=callback", request.url), 303);
  return response;
}
