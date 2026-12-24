import { BRAND } from "@/lib/brand";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const DATE = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "long", year: "numeric" });

/**
 * The email that carries a customer's files (Section 11: a reminder in the delivery email). It promises only what the
 * procedure delivers: deletion from the platform and the team's working devices on a date. It never claims that no copy
 * exists anywhere, because the customer's own mailbox is a copy.
 */
export function composeDeliveryEmail(input: { reference: string; fileNames: string[]; deleteOn: Date; revisionsLeft?: number; siteUrl: string }) {
  const date = DATE.format(input.deleteOn);
  const page = `${input.siteUrl.replace(/\/$/, "")}/account/requests/${encodeURIComponent(input.reference)}`;
  const subject = `Your documents are ready (${input.reference})`;
  const lines = [
    `Your documents for request ${input.reference} are attached.`,
    "",
    "Please do these now:",
    "1. Save the attached files somewhere safe on your own device, and check that each one opens.",
    "2. Read them through. If something needs to change, use the request page below to ask for a revision.",
    "3. When you have saved your files, press \"I have saved my files\" on the request page. We then delete your files sooner.",
    "",
    `If you do nothing, we delete your files from our systems on ${date}. After that date we cannot send them again, so keep your own copy.`,
    "",
    `Your request page: ${page}`,
    "",
    `${BRAND.name}`,
  ];
  const html = [
    `<p>Your documents for request <strong>${escapeHtml(input.reference)}</strong> are attached.</p>`,
    "<p>Please do these now:</p>",
    "<ol>",
    "<li>Save the attached files somewhere safe on your own device, and check that each one opens.</li>",
    "<li>Read them through. If something needs to change, use the request page to ask for a revision.</li>",
    "<li>When you have saved your files, press &ldquo;I have saved my files&rdquo; on the request page. We then delete your files sooner.</li>",
    "</ol>",
    `<p>If you do nothing, we delete your files from our systems on <strong>${escapeHtml(date)}</strong>. After that date we cannot send them again, so keep your own copy.</p>`,
    `<p><a href="${escapeHtml(page)}">Your request page</a></p>`,
    `<p>${BRAND.name}</p>`,
  ].join("\n");
  return { subject, text: lines.join("\n"), html };
}
