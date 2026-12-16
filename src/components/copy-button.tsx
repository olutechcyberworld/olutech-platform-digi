"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";

/** Copies one value (an account number, a payment reference) and says so, for a person who is switching to their bank's app. */
export function CopyButton({ value, label, done, className = "" }: { value: string; label: string; done: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = setTimeout(() => setState("idle"), 2200);
    return () => clearTimeout(t);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <button type="button" onClick={copy} className={`btn btn-secondary btn-sm press ${className}`} aria-label={`${label}: ${value}`}>
      <Icon name={state === "copied" ? "check" : "copy"} size={16} />
      <span aria-live="polite">{state === "copied" ? done : state === "failed" ? value : label}</span>
    </button>
  );
}
