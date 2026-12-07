import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { parseEmailConfig } from "@/lib/email/config-schema";
import { createLogProvider } from "@/lib/email/log";
import { createMemoryProvider } from "@/lib/email/memory";
import { createResendProvider } from "@/lib/email/resend";
import { MAX_ATTACHMENT_BYTES, type EmailMessage } from "@/lib/email/types";
import { maskAddress, safeTags, validateEmailMessage } from "@/lib/email/validate";

const message: EmailMessage = {
  to: "customer@example.com",
  subject: "Your CV is ready",
  text: "Hello",
  idempotencyKey: "delivery-0001",
};

function resendWith(response: () => Response | Promise<Response>) {
  const fetchImpl = vi.fn(async () => response());
  return { fetchImpl, provider: createResendProvider({ apiKey: "re_test_0123456789", from: "Olutech <hello@olutechworld.com>", fetchImpl: fetchImpl as unknown as typeof fetch }) };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("Resend adapter", () => {
  it("posts to the documented endpoint with the key, the idempotency key and one recipient", async () => {
    const { fetchImpl, provider } = resendWith(() => json(200, { id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" }));
    const result = await provider.send({ ...message, html: "<p>Hello</p>", tags: { ticket: "OC-0001", "bad tag": "x" }, attachments: [{ filename: "cv.pdf", content: new Uint8Array([1, 2, 3]) }] });
    expect(result).toEqual({ ok: true, providerMessageId: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer re_test_0123456789");
    expect(headers["Idempotency-Key"]).toBe("delivery-0001");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ from: "Olutech <hello@olutechworld.com>", to: ["customer@example.com"], subject: "Your CV is ready", text: "Hello", html: "<p>Hello</p>" });
    expect(body.attachments).toEqual([{ filename: "cv.pdf", content: "AQID" }]);
    expect(body.tags).toEqual([{ name: "ticket", value: "OC-0001" }]);
  });

  it("marks quota, rate-limit and server errors retryable, and keeps only a code", async () => {
    for (const [status, name, retryable] of [
      [429, "daily_quota_exceeded", true],
      [429, "rate_limit_exceeded", true],
      [500, "application_error", true],
      [503, "service_unavailable", true],
      [409, "concurrent_idempotent_requests", true],
      [409, "invalid_idempotent_request", false],
      [403, "validation_error", false],
      [422, "invalid_attachment", false],
      [401, "missing_api_key", false],
    ] as const) {
      const { provider } = resendWith(() => json(status, { name, message: "contains customer@example.com", statusCode: status }));
      const result = await provider.send(message);
      expect(result).toEqual({ ok: false, retryable, error: `resend:${status}:${name}` });
      expect(JSON.stringify(result)).not.toContain("customer@example.com");
    }
  });

  it("treats network failure and an unreadable error body safely", async () => {
    const down = resendWith(() => {
      throw new Error("socket hang up");
    });
    expect(await down.provider.send(message)).toEqual({ ok: false, retryable: true, error: "resend:network_error" });
    const odd = resendWith(() => new Response("<html>bad gateway</html>", { status: 502 }));
    expect(await odd.provider.send(message)).toEqual({ ok: false, retryable: true, error: "resend:502:unknown" });
    const noId = resendWith(() => json(200, {}));
    expect(await noId.provider.send(message)).toEqual({ ok: false, retryable: true, error: "resend:missing_id" });
  });

  it("refuses invalid messages before any network call", async () => {
    const { fetchImpl, provider } = resendWith(() => json(200, { id: "x" }));
    const bad: EmailMessage[] = [
      { ...message, to: "a@example.com, b@example.com" },
      { ...message, to: "Name <a@example.com>" },
      { ...message, subject: "Hi\r\nBcc: evil@example.com" },
      { ...message, text: "  " },
      { ...message, idempotencyKey: "" },
      { ...message, attachments: [{ filename: "../x.pdf", content: new Uint8Array(1) }] },
      { ...message, attachments: [{ filename: "big.bin", content: new Uint8Array(MAX_ATTACHMENT_BYTES + 1) }] },
    ];
    for (const m of bad) {
      const result = await provider.send(m);
      expect(result.ok).toBe(false);
      expect(result).toMatchObject({ retryable: false });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("other providers and helpers", () => {
  it("the memory provider records what would be sent", async () => {
    const memory = createMemoryProvider();
    expect(await memory.send(message)).toEqual({ ok: true, providerMessageId: "memory-1" });
    expect(memory.sent).toHaveLength(1);
  });
  it("the log provider never prints the body or the full address", async () => {
    const lines: string[] = [];
    const provider = createLogProvider((l) => lines.push(l));
    await provider.send({ ...message, text: "private body text" });
    expect(lines[0]).toContain("c***@example.com");
    expect(lines[0]).not.toContain("private body text");
    expect(lines[0]).not.toContain("customer@");
  });
  it("masks addresses and filters tags", () => {
    expect(maskAddress("temitope@example.com")).toBe("t***@example.com");
    expect(maskAddress("nonsense")).toBe("***");
    expect(safeTags({ ok: "A-1_b", "no space": "x", v: "bad value" })).toEqual([{ name: "ok", value: "A-1_b" }]);
    expect(validateEmailMessage(message)).toBeNull();
  });
});

describe("email settings", () => {
  const resend = { EMAIL_PROVIDER: "resend", EMAIL_FROM: "Olutech Cyberworld DigitalHub <hello@olutechworld.com>", RESEND_API_KEY: "re_0123456789abcdef" };
  it("accepts a complete Resend configuration", () => {
    expect(parseEmailConfig(resend, "production").EMAIL_PROVIDER).toBe("resend");
  });
  it("requires the API key for Resend and names it without echoing values", () => {
    expect(() => parseEmailConfig({ ...resend, RESEND_API_KEY: undefined })).toThrow(/RESEND_API_KEY/);
    try {
      parseEmailConfig({ ...resend, RESEND_API_KEY: "wrong-secret-value" });
    } catch (e) {
      expect(String(e)).toMatch(/RESEND_API_KEY/);
      expect(String(e)).not.toContain("wrong-secret-value");
    }
  });
  it("rejects a sender address that could inject headers", () => {
    expect(() => parseEmailConfig({ ...resend, EMAIL_FROM: "a@example.com\r\nBcc: x@example.com" })).toThrow(/EMAIL_FROM/);
    expect(() => parseEmailConfig({ ...resend, EMAIL_FROM: "not an address" })).toThrow(/EMAIL_FROM/);
  });
  it("treats a blank setting as not set, because an empty line in .env.local gives an empty string", () => {
    const log = { EMAIL_PROVIDER: "log", EMAIL_FROM: "Olutech Cyberworld DigitalHub <hello@olutechworld.com>" };
    expect(parseEmailConfig({ ...log, RESEND_API_KEY: "" }, "development").EMAIL_PROVIDER).toBe("log");
    expect(parseEmailConfig({ ...log, RESEND_API_KEY: "   " }, "development").RESEND_API_KEY).toBeUndefined();
    // for Resend a blank key is still a missing key, named once
    let message = "";
    try { parseEmailConfig({ ...resend, RESEND_API_KEY: "" }); } catch (e) { message = String(e); }
    expect(message).toMatch(/RESEND_API_KEY/);
    expect(message.match(/RESEND_API_KEY/g)).toHaveLength(1);
    // blank provider and sender are still errors
    expect(() => parseEmailConfig({ ...log, EMAIL_PROVIDER: "" }, "development")).toThrow(/EMAIL_PROVIDER/);
    expect(() => parseEmailConfig({ ...log, EMAIL_FROM: "  " }, "development")).toThrow(/EMAIL_FROM/);
  });
  it("ignores spaces around a value but never lets a line break inside one through", () => {
    expect(parseEmailConfig({ EMAIL_PROVIDER: " log ", EMAIL_FROM: "  dev@example.com  " }, "development").EMAIL_FROM).toBe("dev@example.com");
    expect(() => parseEmailConfig({ EMAIL_PROVIDER: "log", EMAIL_FROM: "dev@example.com\r\nBcc: x@example.com" }, "development")).toThrow(/EMAIL_FROM/);
  });
  it("accepts the settings exactly as .env.example ships them, once the log provider is chosen for development", () => {
    const raw: Record<string, string> = {};
    for (const line of readFileSync(".env.example", "utf8").split("\n")) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      // a .env loader removes one pair of surrounding quotes
      if (m) raw[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
    expect(raw.RESEND_API_KEY).toBe("");
    expect(parseEmailConfig({ EMAIL_PROVIDER: "log", EMAIL_FROM: raw.EMAIL_FROM, RESEND_API_KEY: raw.RESEND_API_KEY }, "development").EMAIL_PROVIDER).toBe("log");
  });
  it("allows the log provider in development and refuses it in production", () => {
    const log = { EMAIL_PROVIDER: "log", EMAIL_FROM: "dev@example.com" };
    expect(parseEmailConfig(log, "development").EMAIL_PROVIDER).toBe("log");
    expect(() => parseEmailConfig(log, "production")).toThrow(/development only/);
  });
});
