import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Olutech Cyberworld DigitalHub",
    template: "%s | Olutech Cyberworld DigitalHub",
  },
  description: "Assisted online services for students and working professionals.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
