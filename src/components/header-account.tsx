"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { getMessages } from "@/lib/i18n";

const noop = () => () => {};
/** A hint, never a check: the sign-in cookie is there. The account page itself checks the session and sends a visitor to sign in if it has ended. */
const hasSessionCookie = () => /(?:^|;\s*)sb-[^=;]*-auth-token/.test(document.cookie);

/** The header's right-hand control: "Sign in" for a visitor, "Your account" once a sign-in cookie is present. Pages stay static. */
export function HeaderAccount({ className = "" }: { className?: string }) {
  const m = getMessages();
  const signedIn = useSyncExternalStore(noop, hasSessionCookie, () => false);
  return signedIn
    ? <Link href="/account" className={className}>{m.nav.account}</Link>
    : <Link href="/signin" className={className}>{m.nav.signIn}</Link>;
}
