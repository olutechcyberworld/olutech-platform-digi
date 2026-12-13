import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ live: [] as { slug: string; name: string; door: number }[], preview: [] as { slug: string; name: string; door: number }[], customer: null as null | { is_test: boolean }, contact: undefined as string | undefined }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/navigation", () => ({ redirect: vi.fn((to: string) => { throw new Error(`REDIRECT ${to}`); }) }));
vi.mock("@/lib/services/catalogue", () => ({
  listLiveServices: vi.fn(async (door?: number) => state.live.filter((s) => door === undefined || s.door === door)),
  listPreviewServices: vi.fn(async (door: number) => state.preview.filter((s) => s.door === door)),
}));
vi.mock("@/lib/auth/customer", () => ({ getCurrentCustomer: async () => ({ customer: state.customer }) }));
vi.mock("@/lib/env/public", () => ({ getPublicEnv: () => ({ NEXT_PUBLIC_CONTACT_EMAIL: state.contact, NEXT_PUBLIC_SITE_URL: "https://dh.test" }) }));

import { DoorContent } from "@/components/door-page";
import { NotYetOpen } from "@/components/not-yet-open";
import { SiteHeader } from "@/components/site-header";
import Home from "@/app/page";
import ServicesPage from "@/app/services/page";
import { doorBySlug } from "@/lib/brand";
import { listPreviewServices } from "@/lib/services/catalogue";

const cafe = doorBySlug("cafe")!;
const research = doorBySlug("research")!;
const html = (el: unknown) => renderToStaticMarkup(el as never);

beforeEach(() => { state.live = []; state.preview = []; state.customer = null; state.contact = undefined; vi.mocked(listPreviewServices).mockClear(); });

describe("a door with nothing live", () => {
  it("shows the brand's own message, not a bare not-found, with a way back and a way to the other door", async () => {
    const out = html(await DoorContent({ door: cafe }));
    expect(out).toContain("Digital cyber cafe is opening soon");
    expect(out).toContain("Olutech Cyberworld DigitalHub");
    expect(out).toContain('href="/"');
    expect(out).toContain('href="/research"');
    expect(out).not.toMatch(/not found|404/i);
  });
  it("shows the contact address only when one is configured", async () => {
    expect(html(await DoorContent({ door: research }))).not.toContain("mailto:");
    state.contact = "hello@olutechworld.com";
    expect(html(await DoorContent({ door: research }))).toContain('href="mailto:hello@olutechworld.com"');
  });
  it("is the same for both doors, naming each door", async () => {
    expect(html(await DoorContent({ door: research }))).toContain("Assisted research support is opening soon");
  });
});

describe("a door with live services", () => {
  it("lists only its own live services, and shows no brand message", async () => {
    state.live = [{ slug: "cv-writing", name: "CV writing", door: 1 }, { slug: "topic-guidance", name: "Topic guidance", door: 2 }];
    const out = html(await DoorContent({ door: cafe }));
    expect(out).toContain('href="/services/cv-writing"');
    expect(out).not.toContain("topic-guidance");
    expect(out).not.toContain("opening soon");
  });
});

describe("test mode", () => {
  it("lists a door's draft services for a test account only, and never asks for them otherwise", async () => {
    state.preview = [{ slug: "cv-writing", name: "CV writing", door: 1 }];
    expect(html(await DoorContent({ door: cafe }))).not.toContain("Test mode");
    expect(listPreviewServices).not.toHaveBeenCalled();
    state.customer = { is_test: false };
    expect(html(await DoorContent({ door: cafe }))).not.toContain("Test mode");
    expect(listPreviewServices).not.toHaveBeenCalled();
    state.customer = { is_test: true };
    const out = html(await DoorContent({ door: cafe }));
    expect(out).toContain("Test mode: not open to customers yet");
    expect(out).toContain('href="/services/cv-writing"');
    expect(out).toContain("opening soon");
  });
});

describe("the brand message for a service that is not open", () => {
  it("names no door and gives no hint about what exists", () => {
    const out = html(createElement(NotYetOpen, {}));
    expect(out).toContain("This service is not open yet");
    expect(out).toContain("Olutech Cyberworld DigitalHub");
    expect(out).not.toContain("research");
  });
  it("replaces the bare not-found on both service pages", () => {
    for (const f of ["src/app/services/[slug]/page.tsx", "src/app/services/[slug]/request/page.tsx"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/notFound/);
      expect(src, f).toContain("<NotYetOpen");
    }
  });
});

describe("the landing page and navigation", () => {
  it("offers both doors and says one sign-in opens both", () => {
    const page = html(createElement(Home));
    expect(page).toContain("Two doors, one sign-in");
    // Look inside the doors section only: the page header also carries both door links.
    const out = page.slice(page.indexOf('id="doors"'));
    expect(out.match(/href="\/(cafe|research)"/g)).toEqual(['href="/cafe"', 'href="/research"']);
    expect(out).toContain("Digital cyber cafe");
    expect(out).toContain("Assisted research support");
    expect(page).toContain('href="/signin"');
  });
  it("puts the doors in the header, and sends the old all-services page to the doors", () => {
    const out = html(createElement(SiteHeader));
    expect(out).toContain('href="/cafe"');
    expect(out).toContain('href="/research"');
    expect(out).not.toContain('href="/services"');
    expect(() => ServicesPage()).toThrowError(/^REDIRECT \/$/);
  });
  it("makes no claim a door is open, and makes no promise about writing for the customer", () => {
    const out = html(createElement(Home)).toLowerCase();
    expect(out).not.toMatch(/now open|we write your|ghostwrit|100 ?%|guarantee/);
  });
});
