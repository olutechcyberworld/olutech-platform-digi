import { z } from "zod";

/** Server-only secrets. Kept free of the server-only import so that tests can load it. */
const serverSchema = z.object({
  SUPABASE_SECRET_KEY: z.string().min(20),
});

export type ServerEnv = z.infer<typeof serverSchema>;

export function parseServerEnv(raw: Record<string, string | undefined>): ServerEnv {
  const result = serverSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues.map((i) => i.path.join(".") || "(root)").join(", ");
    throw new Error(`Invalid or missing server environment settings: ${problems}. See .env.example.`);
  }
  return result.data;
}
