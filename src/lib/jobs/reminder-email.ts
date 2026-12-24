import { BRAND } from "@/lib/brand";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const DATE = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "long", year: "numeric" });

export type ReminderKind = "deletion_warning_1" | "deletion_warning_2" | "post_deletion_notice";

/**
 * The three emails that Section 11 promises around deletion: two reminders before it and a short notice after it.
 * English only until phase 6. They carry the request reference, the date and a link to the request page, and nothing
 * else: no name, no file name, no document title. They promise only what the procedure delivers (deletion from our
 * systems on a date) and never that no copy exists anywhere, because the customer's own mailbox is a copy.
 * DRAFT WORDING: the owner reviews it before launch, and the data protection adviser reviews the notices.
 */
export function composeReminderEmail(kind: ReminderKind, input: { reference: string; date: Date; siteUrl: string }): { subject: string; text: string; html: string } {
  const date = DATE.format(input.date);
  const page = `${input.siteUrl.replace(/\/$/, "")}/account/requests/${encodeURIComponent(input.reference)}`;
  const ref = input.reference;

  const copy: Record<ReminderKind, { subject: string; lines: string[] }> = {
    deletion_warning_1: {
      subject: `Reminder: we delete your files on ${date} (${ref})`,
      lines: [
        `This is a reminder about request ${ref}.`,
        `We will delete your files from our systems on ${date}. After that date we cannot send them again.`,
        "If you have not saved the files we emailed you, please do it now and check that each one opens.",
        "If you have saved them, press \"I have saved my files\" on your request page and we will delete them sooner. If something needs to change and you still have revisions left, you can ask for it on the same page.",
      ],
    },
    deletion_warning_2: {
      subject: `Last reminder: we delete your files on ${date} (${ref})`,
      lines: [
        `This is the last reminder about request ${ref}.`,
        `We delete your files from our systems on ${date}. After that we cannot send them again.`,
        "If you have not yet saved the files we emailed you, please do it now.",
        "If you have saved them, press \"I have saved my files\" on your request page.",
      ],
    },
    post_deletion_notice: {
      subject: `Your files have been deleted (${ref})`,
      lines: [
        `As we told you, we have deleted the files for request ${ref} from our systems.`,
        "We keep only a short record of the request: its reference, the service, the price, the payment status, the dates and a fingerprint of each file. We cannot send the files again. If you need documents again, please make a new request.",
      ],
    },
  };

  const { subject, lines } = copy[kind];
  const text = [...lines.flatMap((l) => [l, ""]), `Your request page: ${page}`, "", `${BRAND.name}`].join("\n");
  const html = [
    ...lines.map((l) => `<p>${escapeHtml(l)}</p>`),
    `<p><a href="${escapeHtml(page)}">Your request page</a></p>`,
    `<p>${BRAND.name}</p>`,
  ].join("\n");
  return { subject, text, html };
}
