/**
 * Tells the business mailbox that something needs attention. Only the event, the reference and the time: never a name,
 * an answer or a file. A failure is logged by kind and never undoes what the customer did.
 */
export async function notifyBusiness(event: string, reference: string): Promise<void> {
  try {
    // Loaded here so that a problem with the email settings can never stop the customer's own action.
    const { getEmailProvider } = await import("./index");
    const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
    const at = new Date().toLocaleString("en-GB", { timeZone: "Africa/Lagos" });
    const result = await getEmailProvider().send({
      to: process.env.BUSINESS_EMAIL?.trim() || "support@olutechworld.com",
      subject: `${event}: ${reference}`,
      text: `${event}\nReference: ${reference}\nTime (Lagos): ${at}\n\n${site}/staff`,
      idempotencyKey: `business/${event}/${reference}/${Math.floor(Date.now() / 60_000)}`.replace(/\s+/g, "-"),
    });
    if (!result.ok) console.error("business notice not sent");
  } catch {
    console.error("business notice not sent");
  }
}
