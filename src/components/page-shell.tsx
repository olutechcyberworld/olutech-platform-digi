import type { ReactNode } from "react";
import { getMessages } from "@/lib/i18n";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";

/** The public frame. `bleed`: the page lays out its own full-width bands, and the header lies over the first one. */
export function PageShell({ children, bleed = false }: { children: ReactNode; bleed?: boolean }) {
  return (
    <div className="relative flex min-h-dvh flex-col">
      <a href="#main" className="skip-link">{getMessages().nav.skip}</a>
      <SiteHeader overlay={bleed} />
      <main id="main" className={bleed ? "flex-1" : "wrap flex-1 py-10 sm:py-14"}>
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
