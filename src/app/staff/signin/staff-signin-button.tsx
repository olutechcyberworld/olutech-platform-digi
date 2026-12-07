"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/browser";

export function StaffSignInButton() {
  const [failed, setFailed] = useState(false);
  async function signIn() {
    setFailed(false);
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent("/staff")}`;
    const { error } = await createClient().auth.signInWithOAuth({ provider: "google", options: { redirectTo } });
    if (error) setFailed(true);
  }
  return (
    <div className="max-w-md">
      {failed && <p role="alert" className="mb-4 rounded-md border border-line bg-surface px-4 py-3 text-sm">Sign-in did not start. Please try again.</p>}
      <button type="button" onClick={signIn} className="w-full rounded-md bg-signal px-5 py-3 text-base font-medium text-on-signal hover:opacity-90">
        Continue with Google
      </button>
    </div>
  );
}
