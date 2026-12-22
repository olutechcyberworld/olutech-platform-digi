"use client";

import { usePathname } from "next/navigation";

export function WhatsAppButton() {
  const path = usePathname();
  const number = (process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "").replace(/\D/g, "");
  if (!number || path.startsWith("/staff")) return null;
  const reference = /^\/account\/requests\/([^/]+)/.exec(path)?.[1];
  const text = reference ? `Hello, I need help with request ${reference}.` : "Hello, I need help.";
  return (
    <a
      href={`https://wa.me/${number}?text=${encodeURIComponent(text)}`}
      target="_blank"
      rel="noopener noreferrer"
      title="Do not send your NIN, passwords or documents on WhatsApp"
      className="btn btn-primary btn-sm press fixed bottom-24 right-4 z-40 lg:bottom-6"
    >
      WhatsApp help
    </a>
  );
}
