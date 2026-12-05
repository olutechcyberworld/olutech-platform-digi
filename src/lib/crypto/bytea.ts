import { bytesToHex, hexToBytes } from "./bytes";

/** Postgres `bytea` travels through the data API as a hex string with a leading backslash-x. */
export function toPgBytea(bytes: Uint8Array): string {
  return "\\x" + bytesToHex(bytes);
}

export function fromPgBytea(value: unknown): Uint8Array {
  if (typeof value !== "string" || !/^\\x([0-9a-fA-F]{2})*$/.test(value)) {
    throw new Error("Value is not a Postgres hex bytea string.");
  }
  return hexToBytes(value.slice(2));
}
