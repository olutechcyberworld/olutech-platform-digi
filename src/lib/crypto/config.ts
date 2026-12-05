import "server-only";
import { createSensitiveCodec, parseKeyRing, type SensitiveCodec } from "./sensitive";

let cached: SensitiveCodec | undefined;

/** Server code only. Reads the key settings the first time it is needed, so pages that do not use encryption need no key. */
export function getSensitiveCodec(): SensitiveCodec {
  cached ??= createSensitiveCodec(
    parseKeyRing({
      SENSITIVE_DATA_KEY: process.env.SENSITIVE_DATA_KEY,
      SENSITIVE_DATA_KEY_PREVIOUS: process.env.SENSITIVE_DATA_KEY_PREVIOUS,
    }),
  );
  return cached;
}
