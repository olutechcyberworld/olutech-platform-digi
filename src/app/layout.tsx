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
    default: "Olutech Cyberworld DigitalHub",
    template: "%s | Olutech Cyberworld DigitalHub",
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
    <html lang="en">
      <body>
        {children}
        <WhatsAppButton />
      </body>
    </html>
  );
}
