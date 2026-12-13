import type { AccessItem } from "./team";
import { DOOR_NAMES, ROLE_NAMES, doorName, sortAccess } from "./team";

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type WelcomeKind = "registered" | "changed";
export type WelcomeInput = { fullName: string; email: string; isAdmin: boolean; access: readonly AccessItem[]; siteUrl: string };

/**
 * The email a person receives when an admin registers them, or changes what they may do (patch 0013). It says what the
 * person holds, what each part lets them do, and how to start. It describes only what the platform does today, and says
 * plainly where a screen is not built yet. It carries no secret and no link that signs anyone in: the person signs in
 * themselves, with their own Google account and their own authenticator.
 * DRAFT WORDING: the owner reviews it before staff are invited, and the data protection adviser reviews the working rules.
 */
export function composeStaffEmail(kind: WelcomeKind, input: WelcomeInput): { subject: string; text: string; html: string } {
  const first = input.fullName.split(" ")[0] || "there";
  const signIn = `${input.siteUrl.replace(/\/$/, "")}/staff/signin`;
  const items = sortAccess(input.access);

  const holds: string[] = input.isAdmin
    ? ["Admin. You can do everything in the staff area, in both doors."]
    : items.map((a) => `${ROLE_NAMES[a.role]}, ${doorName(a.door)}.`);

  const can: string[] = [];
  if (input.isAdmin) {
    can.push(
      "Team: register staff, change what each person may do, deactivate people, and send a test email.",
      "Everything an operator does, in both doors, and you see the work of both doors.",
      "Refunds: only an admin can open a customer's refund account and record a refund as paid. Opening it is recorded with your name.",
    );
  }
  const operatorDoors = items.filter((a) => a.role === "operator").map((a) => a.door);
  if (operatorDoors.includes(1)) {
    can.push(
      `${DOOR_NAMES.cafe}, as operator:`,
      "1. Payments. When a customer says they have paid, check the real credit in the business bank account, not only a screenshot. Record the credit, then confirm it against the customer's payment. Work starts only after you confirm.",
      "2. Work. Open a request that is yours, read what the customer entered, and download their uploaded files when you need them. Every download is recorded.",
      "3. Prepare the document in Word on the work computer, in a folder named only by the request reference, never the customer's name, and never in a folder that syncs to the cloud.",
      "4. Upload the finished file (PDF or Word, up to 15 MB each, at most five) and press Send to customer. The customer receives it by email.",
      "5. If the customer asks for a change, the request returns to you. Two changes are included in the price.",
      "6. After delivery you get a deletion task. Delete your working folder, the recycle bin entry, recent-file traces and any WhatsApp or email copy, then sign the task off.",
    );
  }
  if (operatorDoors.includes(2)) {
    can.push(
      `${DOOR_NAMES.research}, as operator: no research service is open yet, so your queue stays empty until the first one is published. Until then, sign in once so that your sign-in is linked to this address. The steps above for payments, work and deletion will apply to research requests in the same way.`,
    );
  }
  for (const a of items.filter((x) => x.role === "reviewer")) {
    can.push(
      `${DOOR_NAMES[a.door === 1 ? "cafe" : "research"]}, as reviewer: you will check the wording and translations of a service before it is published. That screen belongs to the template manager, which is built next, so there is nothing to review yet. Until it arrives, sign in once so that your sign-in is linked to this address.`,
    );
  }

  const intro = kind === "registered"
    ? "An admin has added you to the staff of Olutech Cyberworld DigitalHub."
    : "An admin has changed what you may do on the staff side of Olutech Cyberworld DigitalHub.";

  const lines: string[] = [
    `Hello ${first},`,
    "",
    intro,
    "",
    kind === "registered" ? "What you hold" : "What you now hold",
    ...holds.map((h) => `- ${h}`),
    "",
    "What you can do",
    ...can,
    "",
    "How to sign in",
    `1. Open ${signIn}`,
    `2. Choose Continue with Google and use this address: ${input.email}. Any other Google account is refused.`,
    "3. The first time, you set up an authenticator app (Google Authenticator, Microsoft Authenticator or Authy): scan the code on the screen, then enter the six digits it shows. After that, every sign-in asks for a code.",
    "4. For safety you are signed out after a short time without activity (10 minutes at the moment), and the screen asks \"are you still there?\" first. A long session asks for a fresh code after a few hours.",
    "",
    "Rules for everyone",
    "- Sign in only as yourself, and never share your sign-in or your authenticator.",
    "- Never ask a customer to send an identity number, a date of birth or a one-time code on WhatsApp. The platform sends a secure link for that.",
    "- Keep customers' details out of chats and shared folders. Use the request reference to talk about a request.",
    "",
    "Your admin can change or remove your access at any time. If anything in this email does not match what you see, tell your admin.",
    "",
    "Olutech Cyberworld DigitalHub",
  ];

  const text = lines.join("\n");
  const html = lines
    .map((l) => (l === "" ? "" : /^(What you|How to sign in|Rules for everyone)/.test(l) ? `<h3>${escapeHtml(l)}</h3>` : `<p>${escapeHtml(l)}</p>`))
    .filter(Boolean)
    .join("\n");
  return {
    subject: kind === "registered" ? "You have been added to the Olutech Cyberworld DigitalHub staff" : "Your access to Olutech Cyberworld DigitalHub staff has changed",
    text,
    html,
  };
}

/** The test email an admin sends to themselves to check the email provider is set up. */
export function composeTestEmail(input: { siteUrl: string }): { subject: string; text: string; html: string } {
  const text = [
    "This is a test email from Olutech Cyberworld DigitalHub.",
    "",
    "If you can read it, the email service is set up correctly for your sending address, and customers and staff can be emailed from the platform.",
    "",
    `Sent from ${input.siteUrl.replace(/\/$/, "")}. Nothing needs to be done.`,
  ].join("\n");
  return { subject: "Test email from Olutech Cyberworld DigitalHub", text, html: text.split("\n").map((l) => (l ? `<p>${escapeHtml(l)}</p>` : "")).filter(Boolean).join("\n") };
}
