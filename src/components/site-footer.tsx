import Link from "next/link";
import { getMessages } from "@/lib/i18n";

export function SiteFooter() {
  const m = getMessages();
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-sm text-muted">
        <span>{m.brand}</span>
        <nav className="flex gap-5" aria-label="Legal">
          <Link href="/terms" className="underline underline-offset-4">Terms</Link>
          <Link href="/privacy" className="underline underline-offset-4">Privacy</Link>
        </nav>
      </div>
    </footer>
  );
}
