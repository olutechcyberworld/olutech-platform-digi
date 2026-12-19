import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parsePublicEnv } from "@/lib/env/public";
import { parseServerEnv } from "@/lib/env/server-schema";

const validPublic = {
  NEXT_PUBLIC_SITE_URL: "http://localhost:3000",
  NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_0123456789abcdef",
};

describe("the shared domain setting", () => {
  const parse = (v: string | undefined) => parsePublicEnv({ ...validPublic, NEXT_PUBLIC_ROOT_DOMAIN: v }).NEXT_PUBLIC_ROOT_DOMAIN;
  it("is optional, and blank means not set", () => {
    expect(parse(undefined)).toBeUndefined();
    expect(parse("")).toBeUndefined();
    expect(parse("   ")).toBeUndefined();
  });
  it("takes a plain domain, tidied to lowercase", () => {
    expect(parse("olutechworld.com")).toBe("olutechworld.com");
    expect(parse(" OlutechWorld.COM ")).toBe("olutechworld.com");
    expect(parse("example.co.ng")).toBe("example.co.ng");
  });
  it("refuses an address, a path, a port or anything that is not a domain, so a typo cannot send visitors elsewhere", () => {
    for (const bad of ["https://olutechworld.com", "olutechworld.com/", "olutechworld.com:3000", "olutechworld", ".com", "olu tech.com", "-a.com", "a..com", "cafe.olutechworld.com/x"]) {
      expect(() => parse(bad), bad).toThrow();
    }
  });
  it("is in the example settings, blank", () => {
    expect(readFileSync(".env.example", "utf8")).toMatch(/^NEXT_PUBLIC_ROOT_DOMAIN=$/m);
  });
});

describe("public environment", () => {
  it("accepts a complete configuration and defaults the email link to off", () => {
    expect(parsePublicEnv(validPublic).NEXT_PUBLIC_ENABLE_EMAIL_LINK).toBe("false");
  });
  it("rejects missing or malformed settings and names them without echoing values", () => {
    expect(() => parsePublicEnv({ ...validPublic, NEXT_PUBLIC_SUPABASE_URL: undefined })).toThrow(
      /NEXT_PUBLIC_SUPABASE_URL/,
    );
    expect(() => parsePublicEnv({ ...validPublic, NEXT_PUBLIC_SITE_URL: "not a url" })).toThrow(
      /NEXT_PUBLIC_SITE_URL/,
    );
    try {
      parsePublicEnv({ ...validPublic, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "short-secret" });
    } catch (e) {
      expect(String(e)).not.toContain("short-secret");
    }
  });
  it("rejects an unknown email-link flag", () => {
    expect(() => parsePublicEnv({ ...validPublic, NEXT_PUBLIC_ENABLE_EMAIL_LINK: "yes" })).toThrow();
  });
});

describe("server environment", () => {
  it("requires the secret key", () => {
    expect(() => parseServerEnv({})).toThrow(/SUPABASE_SECRET_KEY/);
    expect(parseServerEnv({ SUPABASE_SECRET_KEY: "sb_secret_0123456789abcdef" }).SUPABASE_SECRET_KEY).toMatch(/^sb_secret_/);
  });
});

describe("environment template", () => {
  const lines = readFileSync(".env.example", "utf8")
    .split("\n")
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l) => l.split("=")[0]);

  it("never gives a secret a NEXT_PUBLIC_ name, which would ship it to every browser", () => {
    for (const name of lines.filter((n) => n.startsWith("NEXT_PUBLIC_"))) {
      expect(name).not.toMatch(/SECRET|SERVICE_ROLE|PASSWORD|PRIVATE/);
    }
  });
  it("lists the secret key without the public prefix", () => {
    expect(lines).toContain("SUPABASE_SECRET_KEY");
  });
  it("lists the encryption and email settings, none of them public", () => {
    for (const name of ["SENSITIVE_DATA_KEY", "SENSITIVE_DATA_KEY_PREVIOUS", "EMAIL_PROVIDER", "EMAIL_FROM", "RESEND_API_KEY"]) {
      expect(lines).toContain(name);
    }
  });
});
