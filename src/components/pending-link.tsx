"use client";

import { useLinkStatus } from "next/link";

/** Put inside a Link: a ring turns while the page it points to is loading, so a tap always gets an answer. */
export function PendingMark({ className = "" }: { className?: string }) {
  const { pending } = useLinkStatus();
  return pending ? <span aria-hidden className={`spinner ${className}`} /> : null;
}
