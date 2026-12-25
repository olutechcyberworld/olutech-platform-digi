import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "@/lib/i18n/en";

const state = vi.hoisted(() => ({ customer: null as null | { is_test: boolean }, live: [] as { slug: string; name: string; category: string; priceMinor: number | null }[], draft: [] as { slug: string; name: string }[] }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }),
  permanentRedirect: vi.fn((to: string) => { throw new Error(`PERMANENT ${to}`); }),
  notFound: vi.fn(() => { throw new Error("NOT_FOUND"); }),
}));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => undefined }));
vi.mock("@/lib/auth/customer", () => ({ getCurrentCustomer: async () => ({ customer: state.customer }) }));
vi.mock("@/lib/services/catalogue", () => ({
  listCatalogue: vi.fn(async () => state.live),
  listPreviewServices: vi.fn(async () => state.draft),
}));
vi.mock("@/components/pending-link", () => ({ PendingMark: () => null }));

import Home, { generateMetadata as homeMeta } from "@/app/page";
import NotFound from "@/app/not-found";
import ServicesPage from "@/app/services/page";
import CafePage from "@/app/cafe/page";
import { CafeSite } from "@/components/cafe-site";
import { NotYetOpen } from "@/components/not-yet-open";
import { SiteHeader } from "@/components/site-header";
import { listCatalogue } from "@/lib/services/catalogue";

const html = (el: unknown) => renderToStaticMarkup(el as never);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ");
const site = en.cafeSite;

beforeEach(() => { vi.unstubAllEnvs(); state.customer = null; state.live = []; state.draft = []; vi.mocked(listCatalogue).mockClear(); });

describe("the home page content", () => {
  it("has a top section that follows light and dark", () => {
    expect(html(createElement(CafeSite)).split("</section>")[0]).not.toMatch(/band-forest|on-forest/);
  });
  it("has one headline and shows live services with their prices", () => {
    const out = html(createElement(CafeSite, { services: [{ slug: "nerd", name: "NERD enrolment", category: "Registrations", priceMinor: 1000000 }] }));
    expect(out.match(/<h1[ >]/g)).toHaveLength(1);
    expect(text(out)).toContain(site.title);
    expect(out).toContain('href="/services/nerd"');
    expect(text(out)).toContain("10,000");
  });
  it("stays short and makes no promise it cannot keep", () => {
    expect(text(html(createElement(CafeSite))).split(" ").length).toBeLessThan(600);
    const all = JSON.stringify(site).toLowerCase();
    // "100% remote" is the owner's statement that there is no walk-in service; no other "100%" is allowed.
    expect(all.replace("100% remote", "")).not.toMatch(/guarantee|100 ?%|popular|best in|#1|trusted by|accredited|authori[sz]ed|affiliated|express/);
    expect(all).not.toContain("\u2014");
  });
  it("states it is a private service", () => {
    expect(site.disclaimer).toContain("We are a private service");
    expect(site.disclaimer).toContain("cannot promise admission, clearance or a result");
  });
});

describe("the home page", () => {
  it("renders with the bleed hero, even when the catalogue fails", async () => {
    vi.mocked(listCatalogue).mockRejectedValueOnce(new Error("down"));
    const el = (await (Home as () => Promise<unknown>)()) as { props: { bleed?: boolean } };
    expect(el.props.bleed).toBe(true);
    expect(text(html(el))).toContain(site.title);
  });
  it("names itself canonically at the site's own address when that is a real https address, and not otherwise", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3000");
    expect(homeMeta().alternates).toBeUndefined();
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://cafe.olutechworld.com/some/path");
    expect(homeMeta().alternates).toEqual({ canonical: "https://cafe.olutechworld.com/" });
    expect(homeMeta().title).toBe(site.metaTitle);
  });
  it("is reached from the old /cafe address by a permanent redirect, and there is no research page at all", () => {
    expect(() => CafePage()).toThrow("PERMANENT /");
    expect(existsSync("src/app/research")).toBe(false);
  });
});

describe("the header", () => {
  it("has one link, to the services list, and links no other site", () => {
    const out = html(createElement(SiteHeader, {}));
    expect(out).toContain('href="/services"');
    expect(text(out)).toContain(en.nav.services);
    expect(out).not.toMatch(/research|olutechworld\.com/i);
  });
});

describe("the page for an address that does not exist", () => {
  it("asks 'Are you lost?', points to the home page and nowhere else, and is not indexed", () => {
    const out = html(createElement(NotFound));
    expect(text(out)).toContain("Are you lost?");
    expect(out).toContain('href="/"');
    expect(out).not.toContain('href="/cafe"');
    expect(out).not.toMatch(/research/i);
    expect(out).not.toMatch(/http-equiv="refresh"/);
  });
});

describe("a service that is not open yet", () => {
  it("shows the brand message and shows the contact address only when given", () => {
    const out = text(html(createElement(NotYetOpen, {})));
    expect(out).toContain("This service is not open yet");
    expect(html(createElement(NotYetOpen, {}))).not.toContain("mailto:");
    expect(html(createElement(NotYetOpen, { contactEmail: "hello@olutechworld.com" }))).toContain('href="mailto:hello@olutechworld.com"');
  });
});

describe("the services page", () => {
  const page = () => ServicesPage({ searchParams: Promise.resolve({}) });
  const cv = { slug: "cv-writing", name: "CV writing", category: "Career", priceMinor: null };
  it("lists live services for everyone and drafts only for test accounts", async () => {
    state.live = [cv];
    state.draft = [{ slug: "letter-writing", name: "Letter writing" }];
    let out = html(await page());
    expect(out).toContain('href="/services/cv-writing"');
    expect(out).not.toContain("letter-writing");
    state.customer = { is_test: true };
    out = html(await page());
    expect(out).toContain('href="/services/letter-writing"');
  });
});

describe("the sources", () => {
  it("keep the notFound calls out of the service pages", () => {
    for (const f of ["src/app/services/[slug]/page.tsx", "src/app/services/[slug]/request/page.tsx"]) expect(readFileSync(f, "utf8"), f).not.toMatch(/notFound/);
  });
  it("no longer read services.door anywhere, so the column can be dropped (patch 0017)", () => {
    const files = ["src/lib/services/catalogue.ts", "src/app/services/page.tsx", "src/app/page.tsx", "src/components/cafe-site.tsx"];
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/\bdoor\b\s*[,:)]|\.door\b|"door"|select\([^)]*door/);
  });
  it("link nowhere to the old two-door anchor: the account and the shell go to what the cafe does", () => {
    for (const f of ["src/app/account/page.tsx", "src/components/app-shell.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toContain("#doors");
      expect(src, f).toMatch(/href(=|: )"\/services"/);
    }
  });
  it("have no host routing: the proxy does not look at the host name", () => {
    expect(existsSync("src/lib/sites.ts")).toBe(false);
    expect(readFileSync("src/proxy.ts", "utf8")).not.toMatch(/host/i);
  });
});
