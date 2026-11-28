import { describe, expect, it } from "vitest";
import { escapeHtml, renderConfirmPage } from "@/lib/auth/confirm-page";

describe("emailed sign-in confirmation page", () => {
  it("escapes markup so a crafted link cannot inject script", () => {
    expect(escapeHtml(`"><script>alert(1)</script>`)).toBe("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;");
    const html = renderConfirmPage(`"><script>x</script>`, "email");
    expect(html).not.toContain("<script>");
  });
  it("posts to the confirm route and consumes nothing on load", () => {
    const html = renderConfirmPage("abc123token", "email");
    expect(html).toContain('method="post" action="/auth/confirm"');
    expect(html).toContain('value="abc123token"');
  });
});
