import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));

describe("brand", () => {
  it("no source file carries a retired name", () => {
    const stale = files("src").filter((f) => /Cyberworld|Digital Cafe/.test(readFileSync(f, "utf8")));
    expect(stale).toEqual([]);
  });
});
