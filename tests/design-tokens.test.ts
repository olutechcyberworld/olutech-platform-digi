import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/app/globals.css", "utf8");

/** The custom properties declared in one block, by name. */
function declared(block: string): Record<string, string> {
  return Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2].toLowerCase()]));
}
const light = declared(/:root \{([^}]*)\}/.exec(css)![1]);
const dark = declared(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{([^}]*)\}/.exec(css)![1]);
const chosenDark = declared(/:root\[data-theme="dark"\] \{([^}]*)\}/.exec(css)![1]);

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("the colour tokens", () => {
  it("are the same whether dark comes from the device or from the button", () => {
    expect(chosenDark).toEqual(dark);
  });
  // Brand constants: the same in both schemes, so the dark block does not repeat them.
  const SAME_IN_BOTH = ["leaf", "sun", "on-sun", "forest-2", "on-forest", "on-forest-muted", "forest-line", "bright", "on-bright", "on-bar"];
  it("are defined for the dark scheme too, unless they are brand constants that never change", () => {
    const missing = Object.keys(light).filter((k) => !(k in dark));
    expect(missing.filter((k) => !SAME_IN_BOTH.includes(k)), "tokens with no dark value").toEqual([]);
    expect(Object.keys(dark).filter((k) => !(k in light)), "dark tokens with no light value").toEqual([]);
    for (const k of SAME_IN_BOTH) if (k in dark) expect(dark[k], k).toBe(light[k]);
  });
  it("are all reachable as Tailwind colours, so pages never need a raw colour", () => {
    const theme = /@theme inline \{([\s\S]*?)\n\}/.exec(css)![1];
    for (const name of Object.keys(light)) if (name !== "focus") expect(theme, name).toContain(`--color-${name}: var(--${name});`);
  });

  // What a person actually gets in each scheme: the dark block over the shared defaults.
  const schemes = { light, dark: { ...light, ...dark } } as const;
  for (const [scheme, t] of Object.entries(schemes)) {
    describe(scheme, () => {
      it("keeps text at 5:1 or more on every surface it sits on", () => {
        for (const bg of ["paper", "surface", "wash"]) {
          expect(ratio(t.ink, t[bg]), `ink on ${bg}`).toBeGreaterThanOrEqual(5);
          expect(ratio(t.muted, t[bg]), `muted on ${bg}`).toBeGreaterThanOrEqual(5);
        }
        for (const bg of ["paper", "surface"]) {
          expect(ratio(t.signal, t[bg]), `signal text on ${bg}`).toBeGreaterThanOrEqual(5);
          expect(ratio(t.danger, t[bg]), `danger text on ${bg}`).toBeGreaterThanOrEqual(5);
        }
        expect(ratio(t["on-signal"], t.signal), "button text").toBeGreaterThanOrEqual(5);
        expect(ratio(t["on-sun"], t.sun), "text on the accent").toBeGreaterThanOrEqual(5);
        expect(ratio(t["on-bar"], t.bar), "staff bar text").toBeGreaterThanOrEqual(5);
        expect(ratio(t["on-forest"], t.forest), "text on the deep green").toBeGreaterThanOrEqual(5);
        expect(ratio(light["on-forest-muted"], t.forest), "muted text on the deep green").toBeGreaterThanOrEqual(5);
        expect(ratio(light["on-bright"], light.bright), "button text on bright green").toBeGreaterThanOrEqual(5);
      });
      it("keeps control borders, the focus ring and the logo green visible (3:1) against the page and its containers", () => {
        for (const bg of ["paper", "surface"]) {
          expect(ratio(t.edge, t[bg]), `control border on ${bg}`).toBeGreaterThanOrEqual(3.4);
          expect(ratio(t.focus, t[bg]), `focus ring on ${bg}`).toBeGreaterThanOrEqual(3);
          expect(ratio(t.leaf, t[bg]), `logo green on ${bg}`).toBeGreaterThanOrEqual(3);
        }
      });
    });
  }
});
