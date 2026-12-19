import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "@/lib/i18n/en";
import { decideHostRoute, doorForHost, doorUrl, rootUrl, siteEnv } from "@/lib/sites";

const state = vi.hoisted(() => ({ customer: null as null | { is_test: boolean }, live: [] as { slug: string; name: string; door: number }[], draft: [] as { slug: string; name: string; door: number }[] }));
vi.mock("next/navigation", () => ({ redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }), notFound: vi.fn(() => { throw new Error("NOT_FOUND"); }) }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => undefined }));
vi.mock("@/lib/auth/customer", () => ({ getCurrentCustomer: async () => ({ customer: state.customer }) }));
vi.mock("@/lib/services/catalogue", () => ({
  listLiveServices: vi.fn(async (door?: number) => state.live.filter((s) => door === undefined || s.door === door)),
  listPreviewServices: vi.fn(async (door: number) => state.draft.filter((s) => s.door === door)),
}));
vi.mock("@/components/pending-link", () => ({ PendingMark: () => null }));

import Home from "@/app/page";
import NotFound from "@/app/not-found";
import ServicesPage from "@/app/services/page";
import CafePage, { generateMetadata as cafeMeta } from "@/app/cafe/page";
import ResearchPage from "@/app/research/page";
import { DoorSite } from "@/components/door-site";
import { NotYetOpen } from "@/components/not-yet-open";
import { SiteHeader } from "@/components/site-header";
import { listLiveServices } from "@/lib/services/catalogue";

const html = (el: unknown) => renderToStaticMarkup(el as never);
const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/\s+/g, " ");
const ROOT = { NEXT_PUBLIC_ROOT_DOMAIN: "olutechworld.com" };
const MAIN = "https://digitalhub.olutechworld.com";

beforeEach(() => { vi.unstubAllEnvs(); state.customer = null; state.live = []; state.draft = []; vi.mocked(listLiveServices).mockClear(); });

describe("where the doors live", () => {
  it("are sub-domains of the shared domain, and routes without one", () => {
    expect(rootUrl(ROOT)).toBe("https://olutechworld.com");
    expect(rootUrl({})).toBeNull();
    expect(doorUrl("cafe", ROOT)).toBe("https://cafe.olutechworld.com");
    expect(doorUrl("research", ROOT)).toBe("https://research.olutechworld.com");
    expect(doorUrl("cafe", {})).toBe("/cafe");
  });
  it("recognise a door by its host name, ignoring case, a port and a trailing dot, and nothing else", () => {
    expect(doorForHost("cafe.olutechworld.com", ROOT)).toBe("cafe");
    expect(doorForHost("Research.OlutechWorld.com:443", ROOT)).toBe("research");
    expect(doorForHost("cafe.olutechworld.com.", ROOT)).toBe("cafe");
    expect(doorForHost("lab.olutechworld.com", ROOT)).toBe("lab");
    for (const host of ["olutechworld.com", "digitalhub.olutechworld.com", "cafe.example.com", "evilcafe.olutechworld.com", "cafe.olutechworld.com.evil.com", "localhost:3000", "", null, undefined]) {
      expect(doorForHost(host as string, ROOT), String(host)).toBeNull();
    }
    expect(doorForHost("cafe.olutechworld.com", {})).toBeNull();
  });
  it("reads the setting from the environment, lowercased, and treats blank as not set", () => {
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", " OlutechWorld.com ");
    expect(siteEnv()).toEqual(ROOT);
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "  ");
    expect(siteEnv()).toEqual({ NEXT_PUBLIC_ROOT_DOMAIN: undefined });
  });
});

describe("what a door's host name does to a request", () => {
  const d = (host: string, pathname: string, search = "") => decideHostRoute({ host, pathname, search }, ROOT, MAIN);
  it("shows a door's landing page at its own address", () => {
    expect(d("cafe.olutechworld.com", "/")).toEqual({ action: "rewrite", path: "/cafe" });
    expect(d("research.olutechworld.com", "/")).toEqual({ action: "rewrite", path: "/research" });
    expect(d("cafe.olutechworld.com", "/cafe")).toEqual({ action: "rewrite", path: "/cafe" });
  });
  it("sends everything else on a door to the main site, keeping the path and the query", () => {
    expect(d("cafe.olutechworld.com", "/signin", "?next=%2Faccount")).toEqual({ action: "redirect", url: `${MAIN}/signin?next=%2Faccount` });
    expect(d("research.olutechworld.com", "/services/cv-writing")).toEqual({ action: "redirect", url: `${MAIN}/services/cv-writing` });
    expect(d("cafe.olutechworld.com", "/staff")).toEqual({ action: "redirect", url: `${MAIN}/staff` });
    expect(d("cafe.olutechworld.com", "/research")).toEqual({ action: "redirect", url: `${MAIN}/research` });
  });
  it("keeps only the origin of the main site, so a path in the setting cannot send anyone elsewhere", () => {
    expect(decideHostRoute({ host: "cafe.olutechworld.com", pathname: "/signin", search: "" }, ROOT, "https://digitalhub.olutechworld.com/some/path")).toEqual({ action: "redirect", url: `${MAIN}/signin` });
  });
  it("serves rather than loops when no main site is set, and sends the reserved third platform to the master page", () => {
    expect(decideHostRoute({ host: "cafe.olutechworld.com", pathname: "/signin", search: "" }, ROOT, undefined)).toEqual({ action: "pass" });
    expect(decideHostRoute({ host: "cafe.olutechworld.com", pathname: "/signin", search: "" }, ROOT, "not a url")).toEqual({ action: "pass" });
    expect(d("lab.olutechworld.com", "/anything")).toEqual({ action: "redirect", url: "https://olutechworld.com" });
  });
  it("leaves every other host alone", () => {
    for (const host of ["digitalhub.olutechworld.com", "localhost:3000", "olutech.workers.dev"]) expect(d(host, "/signin")).toEqual({ action: "pass" });
    expect(decideHostRoute({ host: "cafe.olutechworld.com", pathname: "/", search: "" }, {}, MAIN)).toEqual({ action: "pass" });
  });
});

describe("a door's own page", () => {
  for (const door of ["cafe", "research"] as const) {
    const site = en.doorSites[door];
    const names = en.doors[door];
    it(`${door}: has one heading with the headline, the official name, and the sections in order`, () => {
      const out = html(createElement(DoorSite, { door }));
      expect(out.match(/<h1[ >]/g)).toHaveLength(1);
      expect(text(out)).toContain(site.title);
      expect(text(out)).toContain(names.official);
      expect(text(out)).toContain(names.descriptor);
      const order = [`${door}-title`, `${door}-what`, `${door}-line`, `${door}-how`, `${door}-trust`, `${door}-faq`, `${door}-start`].map((id) => out.indexOf(`id="${id}"`));
      expect(order.every((n) => n > 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });
    it(`${door}: links every service to its own page, and the call to action to the list`, () => {
      const out = html(createElement(DoorSite, { door }));
      expect(out).toContain('id="what"');
      for (const f of site.families) {
        expect(f.href).toMatch(/^\/services\/[a-z-]+$/);
        expect(out).toContain(`href="${f.href}"`);
      }
      expect(out).toContain(`href="${site.primary.href}"`);
      expect(out).toContain('href="#what"');
      expect(new Set(site.families.map((f) => f.href)).size).toBe(site.families.length);
    });
    it(`${door}: shows every question as a native disclosure with no heading inside its summary`, () => {
      const out = html(createElement(DoorSite, { door }));
      expect(out.match(/<details/g)).toHaveLength(site.faq.length);
      expect(out).not.toMatch(/<summary[^>]*>\s*<h\d/);
    });
    it(`${door}: says nothing about whether any service is open, and makes no promise it cannot keep`, () => {
      const all = JSON.stringify(site).toLowerCase();
      expect(all).not.toMatch(/opening soon|coming soon|not open|now open|available now|launch|waitlist|limited time|hurry|last chance|only \d+ left/);
      expect(all).not.toMatch(/guarantee|100 ?%|risk[- ]free|best in|number one|#1|testimonial|thousands|trusted by/);
      // Nothing may suggest an official standing the business has not been given: that is for the owner and the adviser to confirm.
      expect(all).not.toMatch(/authori[sz]ed|accredited|approved by|affiliated|official (partner|agent|service|centre|center|vendor|provider)|recogni[sz]ed by|certified by/);
      expect(all).not.toContain("\u2014");
    });
    it(`${door}: shows the audience line only where the door has one`, () => {
      const out = text(html(createElement(DoorSite, { door })));
      if ("audience" in site) expect(out).toContain(site.audience);
      else expect(out).not.toContain("For undergraduates");
    });
    it(`${door}: gives every list a few real specifics, and no empty field`, () => {
      for (const f of site.families) { expect(f.points.length).toBeGreaterThanOrEqual(3); expect(f.title && f.lead && f.cta).toBeTruthy(); }
      expect(site.boundaries).toHaveLength(3);
      expect(site.trust).toHaveLength(3);
      expect(site.faq.length).toBeGreaterThanOrEqual(6);
      for (const q of site.faq) expect(q.a.length).toBeGreaterThan(30);
    });
  }
  it("the cafe states it is a private service and promises no outcome from an official body", () => {
    const all = JSON.stringify(en.doorSites.cafe);
    expect(all).toContain("We are a private service");
    expect(all).toContain("We are not part of JAMB, WAEC, NECO, NABTEB, NBAIS, NYSC, NERD or any school or government body");
    for (const body of ["JAMB", "WAEC", "NECO", "NABTEB", "NBAIS", "NYSC", "NERD"]) expect(all).toContain(body);
    expect(all).toContain("cannot promise admission, clearance or a result");
    expect(all).toContain("We do not store your portal passwords");
  });
  it("the research door keeps the work the customer's: it does not write, score or guarantee", () => {
    const all = JSON.stringify(en.doorSites.research);
    expect(all).toContain("The work stays yours");
    expect(all).toContain("We will not write your project, paper or thesis for you");
    expect(all).toContain("We do not promise a particular percentage");
    expect(all).toContain("we do not help disguise machine-written text");
    expect(all).toContain("We do not promise acceptance");
    expect(all).toContain("follow its rules");
  });
  it("the research door speaks to more than undergraduates, and covers the four problems", () => {
    const all = JSON.stringify(en.doorSites.research).toLowerCase();
    for (const w of ["undergraduates", "postgraduates", "early-career researchers", "professionals", "similarity", "ai-written", "referencing", "journal manuscript"]) expect(all).toContain(w);
  });
  it("each door page is a public page with the bleed hero", () => {
    for (const Page of [CafePage, ResearchPage]) {
      const el = (Page as () => { type: unknown; props: { bleed?: boolean } })();
      expect(el.props.bleed).toBe(true);
    }
  });
  it("names itself canonically at its sub-domain when there is one, and not otherwise", () => {
    expect(cafeMeta().alternates).toBeUndefined();
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "olutechworld.com");
    expect(cafeMeta().alternates).toEqual({ canonical: "https://cafe.olutechworld.com" });
    expect(cafeMeta().title).toBe(en.doorSites.cafe.metaTitle);
  });
});

describe("the home page and the header", () => {
  it("link to the doors' own addresses when there is a shared domain, and to routes otherwise", () => {
    const plain = html(createElement(Home));
    expect(plain).toContain('href="/cafe"');
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "olutechworld.com");
    const live = html(createElement(Home));
    expect(live).toContain('href="https://cafe.olutechworld.com"');
    expect(live).toContain('href="https://research.olutechworld.com"');
    expect(html(createElement(SiteHeader, {}))).toContain('href="https://cafe.olutechworld.com"');
  });
  it("name the doors by their official short names", () => {
    const out = text(html(createElement(Home)));
    expect(out).toContain("Digital Cafe");
    expect(out).toContain("Digital Research Desk");
    expect(out).not.toContain("Digital cyber cafe");
  });
});

describe("the page for an address that does not exist", () => {
  it("asks 'Are you lost?', points to the home page and to each door, and is not indexed", () => {
    const out = html(createElement(NotFound));
    expect(text(out)).toContain("Are you lost?");
    expect(out).toContain('href="/"');
    expect(out).toContain('href="/cafe"');
    expect(out).toContain('href="/research"');
    expect(out).not.toMatch(/http-equiv="refresh"/);
  });
  it("sends 'home' to the master landing page when there is one", () => {
    vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "olutechworld.com");
    const out = html(createElement(NotFound));
    expect(out).toContain('href="https://olutechworld.com"');
    expect(out).toContain('href="https://research.olutechworld.com"');
  });
});

describe("a service that is not open yet", () => {
  it("shows the brand message, names no door and shows the contact address only when given", () => {
    const out = text(html(createElement(NotYetOpen, {})));
    expect(out).toContain("This service is not open yet");
    expect(out).not.toMatch(/Digital Cafe|Digital Research Desk/);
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
  it("lists every service of both doors for a test account, marking the ones not open", async () => {
    state.customer = { is_test: true };
    state.live = [{ slug: "cv-writing", name: "CV writing", door: 1 }];
    state.draft = [{ slug: "topic-guidance", name: "Topic guidance", door: 2 }];
    const out = html(await ServicesPage());
    expect(out).toContain('href="/services/cv-writing"');
    expect(out).toContain('href="/services/topic-guidance"');
    expect(text(out)).toContain("Olutech Digital Cafe");
    expect(text(out)).toMatch(/Topic guidance not open yet/);
    expect(text(out)).not.toMatch(/CV writing not open yet/);
  });
});

describe("the sources", () => {
  it("keep the old door component and the notFound calls out of the service pages", () => {
    for (const f of ["src/app/services/[slug]/page.tsx", "src/app/services/[slug]/request/page.tsx"]) expect(readFileSync(f, "utf8"), f).not.toMatch(/notFound/);
  });
});
