import { describe, expect, it } from "vitest";
import { isProtectedPath, safeNextPath } from "@/lib/auth/paths";

describe("isProtectedPath", () => {
  it("protects the customer area and everything under it", () => {
    expect(isProtectedPath("/account")).toBe(true);
    expect(isProtectedPath("/account/requests/1")).toBe(true);
  });
  it("leaves public pages open to visitors", () => {
    for (const p of ["/", "/signin", "/terms", "/privacy", "/auth/callback", "/accounting"]) {
      expect(isProtectedPath(p)).toBe(false);
    }
  });
});

describe("safeNextPath", () => {
  it("keeps paths inside this site", () => {
    expect(safeNextPath("/account")).toBe("/account");
    expect(safeNextPath("/account?tab=1")).toBe("/account?tab=1");
  });
  it("falls back for anything that could leave the site", () => {
    const bad = [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "javascript:alert(1)",
      "/javascript:alert(1)",
      "account",
      "/ac\ncount",
      "",
      null,
      undefined,
    ];
    for (const b of bad) expect(safeNextPath(b as string | null | undefined)).toBe("/account");
  });
  it("uses a custom fallback when given one", () => {
    expect(safeNextPath("//x", "/")).toBe("/");
  });
});
