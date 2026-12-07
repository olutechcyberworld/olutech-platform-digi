import { z } from "zod";

/** Plain address, or `Display Name <address>`. No line breaks, which would let a setting inject email headers. */
const FROM = /^(?:[^<>\r\n"]{1,100} )?<?[^\s@<>,;"\r\n]+@[^\s@<>,;"\r\n]+\.[^\s@<>,;"\r\n]+>?$/;

const schema = z
  .object({
    EMAIL_PROVIDER: z.enum(["resend", "log"]),
    EMAIL_FROM: z.string().max(200).regex(FROM),
    RESEND_API_KEY: z.string().startsWith("re_").min(10).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.EMAIL_PROVIDER === "resend" && !value.RESEND_API_KEY) {
      ctx.addIssue({ code: "custom", path: ["RESEND_API_KEY"], message: "required when EMAIL_PROVIDER is resend" });
    }
  });

export type EmailConfig = z.infer<typeof schema>;

/** Names the problem settings without echoing their values. The log provider is refused in production, where it would silently drop every email. */
export function parseEmailConfig(raw: Record<string, string | undefined>, nodeEnv?: string): EmailConfig {
  // A line such as `RESEND_API_KEY=` in .env.local gives an empty string, not an unset value. The example file ships that
  // line blank for people who use the log provider, so a blank or all-space setting counts as not set.
  const cleaned: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(raw)) cleaned[key] = value === undefined || value.trim() === "" ? undefined : value.trim();
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    const problems = [...new Set(result.error.issues.map((i) => i.path.join(".") || "(root)"))].join(", ");
    throw new Error(`Invalid or missing email settings: ${problems}. See .env.example.`);
  }
  if (result.data.EMAIL_PROVIDER === "log" && nodeEnv === "production") {
    throw new Error("EMAIL_PROVIDER=log is for development only and is not allowed in production. See .env.example.");
  }
  return result.data;
}
