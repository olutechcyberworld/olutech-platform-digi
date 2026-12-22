import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Terms of use" };

export default function Page() {
  return <LegalPage title="Terms of use" sections={[
    ["The service", ["We provide online assistance with documents and registrations. We are not a government agency or an examination body. Each service page states what we do, what you do, the price and the turnaround."]],
    ["Your account and details", ["Sign in with your own account and give only your own details, or those you are authorised to give. You are responsible for their accuracy. We may refuse or close a request that appears false or unlawful. We never alter or recreate an official document."]],
    ["Payment", ["The price is shown before you pay. Payment is by bank transfer to the account shown for your request, and work starts once we confirm it has arrived. Card payment will be added later."]],
    ["Underpayment, overpayment and refunds", ["If you underpay, you have three days to pay the difference or ask for a refund. An unclaimed amount remains claimable. If you overpay, we refund the excess within 7 working days of receiving your account details.", "A refund is the amount received less bank charges and stamp duty actually deducted."]],
    ["Delivery and lost files", ["We deliver to your verified email address, never by WhatsApp. After deletion we cannot resend a file and you may need a new request. If our records show the fault was ours, we will put it right at no extra charge."]],
    ["Changes and law", ["We may update these terms. The version in force when you submit a request applies to it. Nigerian law applies, and nothing here removes rights you have as a consumer."]],
  ]} />;
}
