import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";

export const metadata: Metadata = { title: "Privacy notice" };

export default function Page() {
  return <LegalPage title="Privacy notice" sections={[
    ["What we collect", ["Your name and email address from Google sign-in. The answers and files you submit with a request, which may include career history, documents, school records, examination and registration numbers and your National Identification Number. When you pay: the sender name, amount and time you report. When you ask for a refund: your bank account details."]],
    ["Why we use it", ["To provide the service you ask for, confirm your payment, contact you about your request, prevent misuse and keep the business records the law requires. We do not sell your data."]],
    ["Who can see it", ["The staff who handle your request. Answers marked sensitive are encrypted before storage and each time staff open them it is logged. Staff accounts use two-step verification and sign out automatically. We do not ask for banking passwords and do not store portal passwords."]],
    ["Companies that process it for us", ["Google for sign-in, and providers of hosting, database, file storage and email delivery. Some of them process data outside Nigeria. When card payment is enabled, Paystack will process your payment details and we will not receive your full card number. Where a service needs a government body or another provider to receive your details, the service page says so before you submit."]],
    ["How long we keep it", ["Delivered files and request details are deleted about 24 hours after you confirm you have saved them, and otherwise at the latest 14 days after delivery for CVs and letters and 7 days for registrations. Unpaid requests expire after 72 hours. An underpaid request is closed after three days if not settled.", "For 6 years we keep the reference, service, price, payment status, key dates, delivery status and a digital fingerprint of the delivered file, not the file. For an unclaimed underpayment we also keep the amount and bank credit so you can claim it. A form you have not submitted stays in your browser tab for up to two hours."]],
    ["WhatsApp", ["If you message us on WhatsApp, WhatsApp processes that conversation under its own terms. Do not send your NIN, passwords or documents there."]],
    ["Cookies", ["We use the cookies needed to keep you signed in."]],
    ["Your rights", ["Under the Nigeria Data Protection Act 2023 you may ask to see, correct or delete your data, object to its use, or withdraw a consent you gave. Some records must be kept by law. You may also complain to the Nigeria Data Protection Commission."]],
  ]} />;
}
