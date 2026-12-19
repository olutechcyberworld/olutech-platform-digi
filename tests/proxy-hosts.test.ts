import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/lib/supabase/proxy", async () => {
  const { NextResponse } = await import("next/server");
  return { updateSession: vi.fn(async () => { session.calls += 1; return { response: NextResponse.next(), user: null }; }) };
});

import { proxy } from "@/proxy";

const req = (url: string) => new NextRequest(url, { headers: { host: new URL(url).host } });

beforeEach(() => {
  session.calls = 0;
  vi.unstubAllEnvs();
  vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "olutechworld.com");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://digitalhub.olutechworld.com");
});

describe("the proxy on a door's sub-domain", () => {
  it("shows the door's landing page at its address, without touching the sign-in session", async () => {
    const r = await proxy(req("https://cafe.olutechworld.com/"));
    expect(r.headers.get("x-middleware-rewrite")).toBe("https://cafe.olutechworld.com/cafe");
    expect(session.calls).toBe(0);
    const r2 = await proxy(req("https://research.olutechworld.com/"));
    expect(r2.headers.get("x-middleware-rewrite")).toBe("https://research.olutechworld.com/research");
  });
  it("sends sign-in, the account, services and the staff area to the main site with a permanent redirect", async () => {
    for (const path of ["/signin?next=%2Faccount", "/account/requests/DH-1", "/services/cv-writing", "/staff", "/staff/team"]) {
      const r = await proxy(req(`https://cafe.olutechworld.com${path}`));
      expect(r.status, path).toBe(308);
      expect(r.headers.get("location"), path).toBe(`https://digitalhub.olutechworld.com${path}`);
    }
    expect(session.calls).toBe(0);
  });
  it("sends the reserved third platform's address to the master landing page", async () => {
    const r = await proxy(req("https://lab.olutechworld.com/x"));
    expect([r.status, r.headers.get("location")]).toEqual([308, "https://olutechworld.com/"]);
  });
});

describe("the proxy everywhere else", () => {
  it("behaves as before on the main site and on your own computer: the session is refreshed", async () => {
    for (const url of ["https://digitalhub.olutechworld.com/signin", "http://localhost:3000/cafe"]) {
      session.calls = 0;
      const r = await proxy(req(url));
      expect(r.headers.get("x-middleware-rewrite"), url).toBeNull();
      expect(r.status).toBe(200);
      expect(session.calls, url).toBe(1);
    }
  });
  it("does nothing special for any host when no shared domain is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "");
    const r = await proxy(req("https://cafe.olutechworld.com/signin"));
    expect(r.status).toBe(200);
    expect(session.calls).toBe(1);
  });
});
