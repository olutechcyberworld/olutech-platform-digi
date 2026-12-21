import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/lib/supabase/proxy", async () => {
  const { NextResponse } = await import("next/server");
  return { updateSession: vi.fn(async () => { session.calls += 1; return { response: NextResponse.next(), user: null }; }) };
});

import { proxy } from "@/proxy";

const req = (url: string) => new NextRequest(url, { headers: { host: new URL(url).host } });

beforeEach(() => { session.calls = 0; });

describe("the proxy", () => {
  it("refreshes the session on any host and never rewrites or redirects by host name", async () => {
    for (const url of ["https://cafe.olutechworld.com/", "https://cafe.olutechworld.com/services/cv-writing", "https://research.olutechworld.com/signin", "http://localhost:3000/cafe"]) {
      session.calls = 0;
      const r = await proxy(req(url));
      expect(r.headers.get("x-middleware-rewrite"), url).toBeNull();
      expect(r.headers.get("location"), url).toBeNull();
      expect(r.status, url).toBe(200);
      expect(session.calls, url).toBe(1);
    }
  });
  it("still sends a signed-out visitor to sign-in from a protected page, keeping where they were going", async () => {
    const r = await proxy(req("https://cafe.olutechworld.com/account"));
    expect(r.status).toBe(307);
    const to = new URL(r.headers.get("location") ?? "");
    expect(to.pathname).toBe("/signin");
    expect(to.searchParams.get("next")).toBe("/account");
  });
});
