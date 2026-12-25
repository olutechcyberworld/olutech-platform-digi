import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { en } from "@/lib/i18n/en";
import { TRACK_STEPS } from "@/lib/requests/track";

/** Every .tsx file under src. */
function sources(dir = "src"): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith(".tsx") ? [path] : [];
  });
}
const files = sources();

describe("the interface conventions in DESIGN.md", () => {
  it("show a skeleton, never a line of text, while a page streams in", () => {
    const offenders: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/fallback=\{([^}]*)\}/g)) {
        if (!/^<\w*Skeleton\b/.test(m[1].trim())) offenders.push(`${f}: fallback=${m[1].trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("read colour from the tokens: no page or component writes a hex colour of its own", () => {
    const allowed = new Set(["src/app/layout.tsx"]); // the browser-bar colour must be a literal
    const offenders = files.filter((f) => !allowed.has(f.replaceAll("\\", "/")) && /#[0-9a-fA-F]{6}\b/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("give the signed-in areas a loading screen of their own shape", () => {
    for (const f of ["src/app/account/loading.tsx", "src/app/account/requests/[reference]/loading.tsx"]) {
      expect(readFileSync(f, "utf8"), f).toMatch(/Skeleton/);
    }
  });

  it("keep the request tracker's four steps defined for a real request", () => {
    expect(Object.keys(en.services.request.track)).toEqual(expect.arrayContaining([...TRACK_STEPS]));
  });

  it("answer the questions on the home page from what the screens already say: no promise to write for the customer", () => {
    const text = JSON.stringify({ home: en.home, site: en.cafeSite }).toLowerCase().replace("100% remote", ""); // the owner's "no walk-in" statement
    expect(text).not.toMatch(/guarantee|100 ?%|ghostwrit|we write your|now open/);
    expect(en.cafeSite.faq.length).toBeGreaterThanOrEqual(5);
  });
});
