import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Service Schedule" };

export default function Page() {
  return <LegalPage title="Service Schedule" sections={[
    ["Remote fulfilment", ["Services are delivered online. We do not offer physical printing or walk-in collection."]],
    ["Turnaround", ["We work 24 hours a day, 7 days a week. Standard delivery is within 24 hours after your payment is confirmed. Where a service offers Express Priority, its page shows the extra fee and target time before you pay."]],
    ["Fees", ["Official fees and our fee are shown separately. We do not charge for access to a service an official body provides free; our fee then covers our time and processing work. Where an agency sets a maximum processing fee, we do not exceed it."]],
    ["Results and PINs", ["We work only with your own details and a valid PIN or token. A PIN we supply is for you alone. If it is invalid or already used when we deliver it, we replace it or refund its price. We cannot replace a PIN used by you or someone you shared it with."]],
    ["Steps you complete in person", ["We do not offer biometric services, physical NIN cards, changes to NIMC records, or JAMB change of course or institution. Where an agency requires your fingerprint or live photograph, you complete that step at an accredited location."]],
    ["Deletion", ["Retention and deletion periods are set out in the Privacy notice. The period for your request is shown before you pay."]],
  ]} />;
}
