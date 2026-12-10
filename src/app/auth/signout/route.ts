import { NextResponse, type NextRequest } from "next/server";
import { endStaffSession } from "@/lib/staff/session";
import { createRouteClient } from "@/lib/supabase/route";

export async function POST(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/", request.url), 303);
  const supabase = createRouteClient(request, response);
  // A staff session row goes first, so a copied access token stops working for staff functions at once.
  await endStaffSession(supabase);
  await supabase.auth.signOut();
  return response;
}
