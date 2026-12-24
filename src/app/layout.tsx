import { BRAND } from "@/lib/brand";
import { WhatsAppButton } from "@/components/whatsapp-button";
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
// Fonts are served from this site, never from a font host. The variable files carry every weight in one request each,
// and the latin-ext part is only fetched when a page uses a letter it holds (for the Yoruba and Hausa texts of phase 6).
import "@fontsource-variable/bitter";
import "@fontsource-variable/hanken-grotesk";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: `${BRAND.name}`,
    template: `%s | ${BRAND.name}`,
  },
  description: "Assisted online services for students and working professionals.",
};

// The colour of the browser's own bar on a phone, matching the page in each scheme.
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f7f3" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1610" },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies a saved choice before the first paint, so the page does not flash. */}
        <script dangerouslySetInnerHTML={{ __html: `try{var t=localStorage.getItem("theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}` }} />
      </head>
      <body>
        {children}
        <WhatsAppButton />
      </body>
    </html>
  );
}
