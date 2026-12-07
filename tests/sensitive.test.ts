import { describe, expect, it } from "vitest";
import { fromPgBytea, toPgBytea } from "@/lib/crypto/bytea";
import { base64ToBytes, bytesToBase64 } from "@/lib/crypto/bytes";
import {
  createSensitiveCodec,
  parseKeyRing,
  parseKeySlot,
  SensitiveDataError,
  type KeyRing,
} from "@/lib/crypto/sensitive";

const slotText = (id: string, fill: number) => `${id}:${bytesToBase64(new Uint8Array(32).fill(fill))}`;
const ringOf = (current: string, previous?: string): KeyRing =>
  parseKeyRing({ SENSITIVE_DATA_KEY: current, SENSITIVE_DATA_KEY_PREVIOUS: previous });

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";

describe("the previous key setting", () => {
  it("means no previous key when the line is blank or only spaces, as .env.example ships it", () => {
    for (const blank of [undefined, "", "   "]) expect(ringOf(slotText("k1", 7), blank).previous).toBeUndefined();
  });
  it("still checks a previous key that is given", () => {
    expect(ringOf(slotText("k2", 8), slotText("k1", 7)).previous?.id).toBe("k1");
    expect(() => ringOf(slotText("k1", 7), slotText("k1", 7))).toThrow(/different id/);
    expect(() => ringOf(slotText("k2", 8), "not-a-key")).toThrow();
  });
});

describe("sensitive answer encryption", () => {
  const codec = createSensitiveCodec(ringOf(slotText("k1", 7)));

  it("round-trips strings and structured values and tags the key id", async () => {
    for (const value of ["14/06/1996", { state: "Oyo", lga: "Ibadan North" }, ["a", 1, null, true]]) {
      const sealed = await codec.encrypt({ ticketId: T1, fieldKey: "date_of_birth", value });
      expect(sealed.keyId).toBe("k1");
      expect(await codec.decrypt({ ticketId: T1, fieldKey: "date_of_birth", ...sealed })).toEqual(value);
    }
  });

  it("never stores the plaintext and uses a fresh nonce every time", async () => {
    const a = await codec.encrypt({ ticketId: T1, fieldKey: "religion", value: "secret-value-123" });
    const b = await codec.encrypt({ ticketId: T1, fieldKey: "religion", value: "secret-value-123" });
    expect(Buffer.from(a.ciphertext).toString("latin1")).not.toContain("secret-value-123");
    expect(bytesToBase64(a.ciphertext)).not.toBe(bytesToBase64(b.ciphertext));
    expect(a.ciphertext[0]).toBe(1);
  });

  it("refuses a ciphertext moved to another ticket or another field", async () => {
    const sealed = await codec.encrypt({ ticketId: T1, fieldKey: "date_of_birth", value: "x" });
    await expect(codec.decrypt({ ticketId: T2, fieldKey: "date_of_birth", ...sealed })).rejects.toBeInstanceOf(SensitiveDataError);
    await expect(codec.decrypt({ ticketId: T1, fieldKey: "state_of_origin", ...sealed })).rejects.toBeInstanceOf(SensitiveDataError);
  });

  it("detects any tampering with the stored bytes", async () => {
    const sealed = await codec.encrypt({ ticketId: T1, fieldKey: "f", value: "hello" });
    for (const index of [0, 1, 13, sealed.ciphertext.length - 1]) {
      const copy = new Uint8Array(sealed.ciphertext);
      copy[index] ^= 0x01;
      await expect(codec.decrypt({ ticketId: T1, fieldKey: "f", ciphertext: copy, keyId: "k1" })).rejects.toBeInstanceOf(SensitiveDataError);
    }
    await expect(codec.decrypt({ ticketId: T1, fieldKey: "f", ciphertext: new Uint8Array(5), keyId: "k1" })).rejects.toThrow(/format/);
  });

  it("opens old values after a rotation and seals new ones with the new key", async () => {
    const old = await codec.encrypt({ ticketId: T1, fieldKey: "f", value: "before" });
    const rotated = createSensitiveCodec(ringOf(slotText("k2", 9), slotText("k1", 7)));
    expect(await rotated.decrypt({ ticketId: T1, fieldKey: "f", ...old })).toBe("before");
    const fresh = await rotated.encrypt({ ticketId: T1, fieldKey: "f", value: "after" });
    expect(fresh.keyId).toBe("k2");
    const withoutOld = createSensitiveCodec(ringOf(slotText("k2", 9)));
    await expect(withoutOld.decrypt({ ticketId: T1, fieldKey: "f", ...old })).rejects.toThrow(/key id "k1"/);
  });

  it("rejects the wrong key even under the right id", async () => {
    const sealed = await codec.encrypt({ ticketId: T1, fieldKey: "f", value: "v" });
    const impostor = createSensitiveCodec(ringOf(slotText("k1", 8)));
    await expect(impostor.decrypt({ ticketId: T1, fieldKey: "f", ...sealed })).rejects.toBeInstanceOf(SensitiveDataError);
  });

  it("validates the ticket id, field key and size, and keeps secrets out of error text", async () => {
    await expect(codec.encrypt({ ticketId: "not-a-uuid", fieldKey: "f", value: "v" })).rejects.toThrow(/UUID/);
    await expect(codec.encrypt({ ticketId: T1, fieldKey: "bad key\n", value: "v" })).rejects.toThrow(/Field key/);
    await expect(codec.encrypt({ ticketId: T1, fieldKey: "f", value: "x".repeat(70_000) })).rejects.toThrow(/too large/);
    const sealed = await codec.encrypt({ ticketId: T1, fieldKey: "f", value: "very-private-text" });
    sealed.ciphertext[20] ^= 1;
    try {
      await codec.decrypt({ ticketId: T1, fieldKey: "f", ...sealed });
    } catch (e) {
      expect(String(e)).not.toContain("very-private-text");
    }
  });
});

describe("key settings", () => {
  it("accepts id:base64 of exactly 32 bytes", () => {
    expect(parseKeySlot(slotText("k20261130", 1), "X").id).toBe("k20261130");
  });
  it("names the setting but never echoes the value", () => {
    const secret = "not-a-key-but-looks-secret";
    for (const bad of [secret, `k1:${secret}`, `k1:${bytesToBase64(new Uint8Array(16))}`, `bad id:${bytesToBase64(new Uint8Array(32))}`, ""]) {
      try {
        parseKeySlot(bad, "SENSITIVE_DATA_KEY");
        throw new Error("should have thrown");
      } catch (e) {
        expect(String(e)).toMatch(/SENSITIVE_DATA_KEY/);
        expect(String(e)).not.toContain(secret);
      }
    }
  });
  it("requires a current key and distinct ids", () => {
    expect(() => parseKeyRing({})).toThrow(/missing/);
    expect(() => ringOf(slotText("k1", 1), slotText("k1", 2))).toThrow(/different id/);
  });
});

describe("bytes and Postgres bytea", () => {
  it("round-trips base64 and bytea hex", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
    expect(toPgBytea(bytes)).toBe("\\x000102faff");
    expect(fromPgBytea("\\x000102FAFF")).toEqual(bytes);
  });
  it("rejects malformed input", () => {
    expect(() => fromPgBytea("000102")).toThrow();
    expect(() => fromPgBytea("\\xabc")).toThrow();
    expect(() => fromPgBytea(null)).toThrow();
    expect(() => base64ToBytes("not base64!")).toThrow();
  });
});
