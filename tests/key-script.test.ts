import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parseKeySlot } from "@/lib/crypto/sensitive";

describe("key generator script", () => {
  it("prints a line that the key parser accepts, and a different key each time", () => {
    const run = (...args: string[]) =>
      execFileSync("node", ["scripts/generate-encryption-key.mjs", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const first = run("test1");
    const second = run("test1");
    expect(first).toMatch(/^SENSITIVE_DATA_KEY=test1:/);
    expect(first).not.toBe(second);
    expect(parseKeySlot(first.replace("SENSITIVE_DATA_KEY=", ""), "X").bytes).toHaveLength(32);
  });
  it("rejects a bad key id", () => {
    expect(() => execFileSync("node", ["scripts/generate-encryption-key.mjs", "bad id"], { stdio: "ignore" })).toThrow();
  });
});
