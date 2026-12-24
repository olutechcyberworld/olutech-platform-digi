"use client";

/** Switches between light and dark. Until pressed, the page follows the device's setting. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const toggle = () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    try {
      localStorage.setItem("theme", root.dataset.theme);
    } catch {
      // Storage can be blocked; the choice then lasts for this page only.
    }
  };
  return (
    <button type="button" onClick={toggle} aria-label="Switch between light and dark" title="Light or dark" className={`grid size-10 place-items-center rounded-control ${className}`}>
      <svg aria-hidden viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M12 3a9 9 0 0 1 0 18Z" />
      </svg>
    </button>
  );
}
