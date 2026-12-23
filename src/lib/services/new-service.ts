import cv from "../../../config/services/cv.v1.json";
import { parseFormSchema } from "./form-schema";
import { parsePricingRules } from "./pricing";

/** A blank draft: name and phone, one charge, the standard working stages and 7 days' retention. */
export function newService(name: string, category: string, naira: string) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  if (!slug || name.length > 120 || !/^\d{1,7}$/.test(naira) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(category)) throw new Error("new service");
  const form = parseFormSchema({ version: 1, sections: [{ key: "your_details", fields: [
    { key: "full_name", type: "text", required: true, maxLength: 120 }, { key: "phone", type: "phone", required: true },
  ] }] });
  const rules = parsePricingRules({ currency: "NGN", includedRevisions: 1, lines: [{ key: "service", type: "base", priceKey: "service" }] });
  return {
    p_slug: slug, p_category: category, p_form: form, p_rules: rules, p_workflow: cv.workflow,
    p_labels: { "service.name": name, "section.your_details": "Your details", "field.full_name": "Full name", "field.phone": "Phone number", "price.service": name },
    p_scope: "We carry out this service from the details and files you give us. You supply correct information.",
    p_notice: "We use your details only for this request. We email your result to you, then delete your files and request details 7 days after delivery, keeping a minimal business record.",
    p_price_minor: Number(naira) * 100,
  };
}
