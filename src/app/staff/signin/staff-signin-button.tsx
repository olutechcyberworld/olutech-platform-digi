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
      {failed && <p role="alert" className="mb-4 notice">Sign-in did not start. Please try again.</p>}
      <button type="button" onClick={signIn} className="w-full btn btn-primary">
        Continue with Google
      </button>
    </div>
  );
}
