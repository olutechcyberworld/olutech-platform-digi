/**
 * Encryption of sensitive ticket answers (amendment A3).
 *
 * AES-256-GCM through the Web Crypto API, which is built into Node and Cloudflare Workers. Each value gets a fresh random
 * nonce. The ticket id and field key are bound in as associated data, so a ciphertext copied to another ticket or field
 * fails to decrypt. The stored bytes are: 1 version byte, 12 nonce bytes, then ciphertext with its 16-byte tag.
 * The database column `ciphertext` holds those bytes and `key_id` holds the id of the key that sealed them.
 *
 * Errors never contain plaintext, keys or ciphertext.
 */
import { base64ToBytes } from "./bytes";

export const KEY_BYTES = 32;
export const MAX_PLAINTEXT_BYTES = 64 * 1024;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const ENVELOPE_VERSION = 1;
const AAD_PREFIX = "olutech-digitalhub:sensitive:v1";
const KEY_ID = /^[A-Za-z0-9_-]{1,32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELD_KEY = /^[A-Za-z0-9_.-]{1,100}$/;

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export class SensitiveDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SensitiveDataError";
  }
}

export type KeySlot = { id: string; bytes: Uint8Array };
/** `current` seals new values. `previous` (optional) only opens values sealed before the last rotation. */
export type KeyRing = { current: KeySlot; previous?: KeySlot };

/** Parses `id:base64key`. The error names the setting but never echoes its value. */
export function parseKeySlot(raw: string | undefined, settingName: string): KeySlot {
  if (!raw) throw new Error(`${settingName} is missing.`);
  const at = raw.indexOf(":");
  const id = at === -1 ? "" : raw.slice(0, at);
  const encoded = at === -1 ? "" : raw.slice(at + 1);
  if (!KEY_ID.test(id)) throw new Error(`${settingName} must look like id:key, with an id of 1 to 32 letters, digits, _ or -.`);
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(encoded);
  } catch {
    throw new Error(`${settingName} key part is not valid base64.`);
  }
  if (bytes.length !== KEY_BYTES) throw new Error(`${settingName} key must be exactly ${KEY_BYTES} bytes (44 base64 characters).`);
  return { id, bytes };
}

export function parseKeyRing(raw: { SENSITIVE_DATA_KEY?: string; SENSITIVE_DATA_KEY_PREVIOUS?: string }): KeyRing {
  const current = parseKeySlot(raw.SENSITIVE_DATA_KEY, "SENSITIVE_DATA_KEY");
  // A blank line in .env.local (as .env.example ships it) or one of spaces means there is no previous key.
  if (!raw.SENSITIVE_DATA_KEY_PREVIOUS?.trim()) return { current };
  const previous = parseKeySlot(raw.SENSITIVE_DATA_KEY_PREVIOUS, "SENSITIVE_DATA_KEY_PREVIOUS");
  if (previous.id === current.id) throw new Error("SENSITIVE_DATA_KEY_PREVIOUS must use a different id from SENSITIVE_DATA_KEY.");
  return { current, previous };
}

export type SealedValue = { ciphertext: Uint8Array; keyId: string };
export type AnswerBinding = { ticketId: string; fieldKey: string };

export type SensitiveCodec = {
  encrypt(binding: AnswerBinding & { value: JsonValue }): Promise<SealedValue>;
  decrypt(binding: AnswerBinding & { ciphertext: Uint8Array; keyId: string }): Promise<JsonValue>;
};

function associatedData({ ticketId, fieldKey }: AnswerBinding): Uint8Array {
  if (!UUID.test(ticketId)) throw new SensitiveDataError("Ticket id must be a UUID.");
  if (!FIELD_KEY.test(fieldKey)) throw new SensitiveDataError("Field key has unsupported characters or length.");
  return new TextEncoder().encode(`${AAD_PREFIX}\n${ticketId}\n${fieldKey}`);
}

export function createSensitiveCodec(ring: KeyRing): SensitiveCodec {
  const slots = new Map<string, KeySlot>([[ring.current.id, ring.current]]);
  if (ring.previous) slots.set(ring.previous.id, ring.previous);
  const imported = new Map<string, Promise<CryptoKey>>();

  function keyFor(id: string): Promise<CryptoKey> {
    const slot = slots.get(id);
    if (!slot) throw new SensitiveDataError(`No encryption key is configured for key id "${id}".`);
    let key = imported.get(id);
    if (!key) {
      key = crypto.subtle.importKey("raw", slot.bytes as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
      imported.set(id, key);
    }
    return key;
  }

  return {
    async encrypt({ ticketId, fieldKey, value }) {
      const aad = associatedData({ ticketId, fieldKey });
      const serialised = JSON.stringify(value);
      if (serialised === undefined) throw new SensitiveDataError("Value cannot be serialised.");
      const plaintext = new TextEncoder().encode(serialised);
      if (plaintext.length > MAX_PLAINTEXT_BYTES) throw new SensitiveDataError("Value is too large to encrypt.");
      const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
      const sealed = new Uint8Array(
        await crypto.subtle.encrypt(
          { name: "AES-GCM", iv: nonce, additionalData: aad as BufferSource, tagLength: TAG_BYTES * 8 },
          await keyFor(ring.current.id),
          plaintext,
        ),
      );
      const ciphertext = new Uint8Array(1 + NONCE_BYTES + sealed.length);
      ciphertext[0] = ENVELOPE_VERSION;
      ciphertext.set(nonce, 1);
      ciphertext.set(sealed, 1 + NONCE_BYTES);
      return { ciphertext, keyId: ring.current.id };
    },

    async decrypt({ ticketId, fieldKey, ciphertext, keyId }) {
      const aad = associatedData({ ticketId, fieldKey });
      if (ciphertext.length < 1 + NONCE_BYTES + TAG_BYTES || ciphertext[0] !== ENVELOPE_VERSION) {
        throw new SensitiveDataError("Sensitive value has an unsupported format.");
      }
      const nonce = ciphertext.slice(1, 1 + NONCE_BYTES);
      const sealed = ciphertext.slice(1 + NONCE_BYTES);
      let plaintext: ArrayBuffer;
      try {
        plaintext = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: nonce, additionalData: aad as BufferSource, tagLength: TAG_BYTES * 8 },
          await keyFor(keyId),
          sealed,
        );
      } catch (e) {
        if (e instanceof SensitiveDataError) throw e;
        throw new SensitiveDataError("Sensitive value could not be decrypted or has been altered.");
      }
      try {
        return JSON.parse(new TextDecoder().decode(plaintext)) as JsonValue;
      } catch {
        throw new SensitiveDataError("Sensitive value could not be read after decryption.");
      }
    },
  };
}
