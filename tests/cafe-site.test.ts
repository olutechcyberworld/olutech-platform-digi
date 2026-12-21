import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "@/lib/i18n/en";

const state = vi.hoisted(() => ({ customer: null as null | { is_test: boolean }, live: [] as { slug: string; name: string }[], draft: [] as { slug: string; name: string }[] }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }),
  permanentRedirect: vi.fn((to: string) => { throw new Error(`PERMANENT ${to}`); }),
  notFound: vi.fn(() => { throw new Error("NOT_FOUND"); }),
}));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => undefined }));
vi.mock("@/lib/auth/customer", () => ({ getCurrentCustomer: async () => ({ customer: state.customer }) }));
vi.mock("@/lib/services/catalogue", () => ({
  listLiveServices: vi.fn(async () => state.live),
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
import { listLiveServices } from "@/lib/services/catalogue";

const html = (el: unknown) => renderToStaticMarkup(el as never);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ");
const site = en.cafeSite;

beforeEach(() => { vi.unstubAllEnvs(); state.customer = null; state.live = []; state.draft = []; vi.mocked(listLiveServices).mockClear(); });

describe("the cafe's home page", () => {
  it("has one heading with the headline, the official name, and the sections in order", () => {
    const out = html(createElement(CafeSite));
    expect(out.match(/<h1[ >]/g)).toHaveLength(1);
    expect(text(out)).toContain(site.title);
    expect(text(out)).toContain(en.cafe.official);
    expect(text(out)).toContain(en.cafe.descriptor);
    const order = ["cafe-title", "cafe-what", "cafe-line", "cafe-how", "cafe-trust", "cafe-faq", "cafe-start"].map((id) => out.indexOf(`id="${id}"`));
    expect(order.every((n) => n > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it("links every service to its own page, and the call to action to the list", () => {
    const out = html(createElement(CafeSite));
    expect(out).toContain('id="what"');
    for (const f of site.families) {
      expect(f.href).toMatch(/^\/services\/[a-z-]+$/);
      expect(out).toContain(`href="${f.href}"`);
    }
    expect(out).toContain(`href="${site.primary.href}"`);
    expect(out).toContain('href="#what"');
    expect(new Set(site.families.map((f) => f.href)).size).toBe(site.families.length);
  });
  it("shows every question as a native disclosure with no heading inside its summary", () => {
    const out = html(createElement(CafeSite));
    expect(out.match(/<details/g)).toHaveLength(site.faq.length);
    expect(out).not.toMatch(/<summary[^>]*>\s*<h\d/);
  });
  it("says nothing about whether any service is open, and makes no promise it cannot keep", () => {
    const all = JSON.stringify(site).toLowerCase();
    expect(all).not.toMatch(/opening soon|coming soon|not open|now open|available now|launch|waitlist|limited time|hurry|last chance|only \d+ left/);
    expect(all).not.toMatch(/guarantee|100 ?%|risk[- ]free|best in|number one|#1|testimonial|thousands|trusted by/);
    // Nothing may suggest an official standing the business has not been given: that is for the owner and the adviser to confirm.
    expect(all).not.toMatch(/authori[sz]ed|accredited|approved by|affiliated|official (partner|agent|service|centre|center|vendor|provider)|recogni[sz]ed by|certified by/);
    expect(all).not.toContain("\u2014");
  });
  it("gives every list a few real specifics, and no empty field", () => {
    for (const f of site.families) { expect(f.points.length).toBeGreaterThanOrEqual(3); expect(f.title && f.lead && f.cta).toBeTruthy(); }
    expect(site.boundaries).toHaveLength(3);
    expect(site.trust).toHaveLength(3);
    expect(site.faq.length).toBeGreaterThanOrEqual(6);
    for (const q of site.faq) expect(q.a.length).toBeGreaterThan(30);
  });
  it("states it is a private service and promises no outcome from an official body", () => {
    const all = JSON.stringify(site);
    expect(all).toContain("We are a private service");
    expect(all).toContain("We are not part of JAMB, WAEC, NECO, NABTEB, NBAIS, NYSC, NERD or any school or government body");
    for (const body of ["JAMB", "WAEC", "NECO", "NABTEB", "NBAIS", "NYSC", "NERD"]) expect(all).toContain(body);
    expect(all).toContain("cannot promise admission, clearance or a result");
    expect(all).toContain("We do not store your portal passwords");
  });
  it("mentions no other service of the business: this site is the cafe and nothing else", () => {
    const everything = JSON.stringify({ site, home: en.home, cafe: en.cafe, notFound: en.notFound }).toLowerCase();
    expect(everything).not.toMatch(/research desk|two doors|a door|the doors|digital lab/);
  });
});

describe("the home page", () => {
  it("is the cafe's page, with the bleed hero", () => {
    const el = (Home as () => { type: unknown; props: { bleed?: boolean } })();
    expect(el.props.bleed).toBe(true);
    const out = text(html(createElement(Home)));
    expect(out).toContain(site.title);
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
  it("has one link, to what the cafe does on the home page, and links no other site", () => {
    const out = html(createElement(SiteHeader, {}));
    expect(out).toContain('href="/#what"');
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

describe("the services page for test accounts", () => {
  it("sends everyone who is not a test account to the home page, without listing anything", async () => {
    for (const customer of [null, { is_test: false }]) {
      state.customer = customer;
      await expect(ServicesPage()).rejects.toThrow("REDIRECT /");
    }
    expect(listLiveServices).not.toHaveBeenCalled();
  });
  it("lists every service for a test account, marking the ones not open", async () => {
    state.customer = { is_test: true };
    state.live = [{ slug: "cv-writing", name: "CV writing" }];
    state.draft = [{ slug: "letter-writing", name: "Letter writing" }];
    const out = html(await ServicesPage());
    expect(out).toContain('href="/services/cv-writing"');
    expect(out).toContain('href="/services/letter-writing"');
    expect(text(out)).toContain("Olutech Digital Cafe");
    expect(text(out)).toMatch(/Letter writing not open yet/);
    expect(text(out)).not.toMatch(/CV writing not open yet/);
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
      expect(src, f).toMatch(/href(=|: )"\/#what"/);
    }
  });
  it("have no host routing: the proxy does not look at the host name", () => {
    expect(existsSync("src/lib/sites.ts")).toBe(false);
    expect(readFileSync("src/proxy.ts", "utf8")).not.toMatch(/host/i);
  });
});
