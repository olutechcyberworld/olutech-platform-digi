import { BRAND } from "@/lib/brand";

/** Escapes text for safe placement inside an HTML attribute or element. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Page shown when a customer opens an emailed sign-in link. Signing in happens only when they press
 * the button, so mail scanners that open links automatically cannot use up the single-use token.
 */
export function renderConfirmPage(tokenHash: string, type: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Confirm sign-in</title>
<style>body{font-family:system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem;line-height:1.5}
button{font:inherit;padding:.75rem 1.25rem;border:0;border-radius:.5rem;background:#0e7c59;color:#fff;cursor:pointer}
button:focus-visible{outline:3px solid #f2b134;outline-offset:2px}</style></head>
<body><h1>Confirm your sign-in</h1>
<p>Press the button to finish signing in to ${BRAND.name}.</p>
<form method="post" action="/auth/confirm">
<input type="hidden" name="token_hash" value="${escapeHtml(tokenHash)}">
<input type="hidden" name="type" value="${escapeHtml(type)}">
<button type="submit">Confirm sign-in</button></form></body></html>`;
}
