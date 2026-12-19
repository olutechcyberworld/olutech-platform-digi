import { z } from "zod";

/**
 * Settings that are safe to ship to the browser. Every name starts with NEXT_PUBLIC_.
 * Never put a secret in this schema. Secrets belong in ./server-schema.ts.
 */
const publicSchema = z.object({
  NEXT_PUBLIC_SITE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  NEXT_PUBLIC_ENABLE_EMAIL_LINK: z.enum(["true", "false"]).default("false"),
  /** The address shown on pages that say "questions?". Optional: when blank, no address is shown. */
  NEXT_PUBLIC_CONTACT_EMAIL: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.email().optional()),
  /**
   * The shared domain the doors live under, for example olutechworld.com. Each door has its own sub-domain of it (cafe., research.),
   * and the root is where the master landing page lives. Blank on your own computer and on the temporary hosting address, where the doors
   * are simply routes (/cafe, /research).
   */
  NEXT_PUBLIC_ROOT_DOMAIN: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : typeof v === "string" ? v.trim().toLowerCase() : v),
    z.string().regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/, "a domain such as olutechworld.com, with no https:// and no path").optional(),
  ),
});

export type PublicEnv = z.infer<typeof publicSchema>;

/** Validates a set of raw values. Error text names the failing settings but never echoes their values. */
export function parsePublicEnv(raw: Record<string, string | undefined>): PublicEnv {
  const result = publicSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((i) => i.path.join(".") || "(root)").join(", ");
    throw new Error(`Invalid or missing public environment settings: ${problems}. See .env.example.`);
  }
  return result.data;
}

/**
 * Next.js only inlines NEXT_PUBLIC_ values into browser code when they are written out
 * literally as process.env.NEXT_PUBLIC_NAME, so each one is listed here by hand.
 */
export function getPublicEnv(): PublicEnv {
  return parsePublicEnv({
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_ENABLE_EMAIL_LINK: process.env.NEXT_PUBLIC_ENABLE_EMAIL_LINK,
    NEXT_PUBLIC_CONTACT_EMAIL: process.env.NEXT_PUBLIC_CONTACT_EMAIL,
    NEXT_PUBLIC_ROOT_DOMAIN: process.env.NEXT_PUBLIC_ROOT_DOMAIN,
  });
}
