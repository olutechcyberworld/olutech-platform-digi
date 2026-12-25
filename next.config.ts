import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

// This computer's own network addresses, so a phone on the same Wi-Fi can load the dev server without any setting.
const lan = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal).map((n) => n!.address);

const nextConfig: NextConfig = {
  // Cache Components is off on purpose: the Cloudflare adapter does not fully support it yet,
  // and pages returned errors in the Workers runtime when it was on. Revisit when support lands.
  cacheComponents: false,
  // Development only: addresses, besides localhost, allowed to load the dev server's scripts (e.g. a phone on your Wi-Fi).
  allowedDevOrigins: [...lan, ...(process.env.DEV_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean)],
  partialPrefetching: false,
  experimental: {
    // Uploads travel through server actions. The largest file accepted is a 15 MiB deliverable (patch 0010), plus a little
    // for the form's own bytes. The default limit is 1 MB, which would refuse every real document.
    serverActions: { bodySizeLimit: "16mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
