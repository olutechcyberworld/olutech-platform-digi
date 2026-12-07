import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Cache Components is off on purpose: the Cloudflare adapter does not fully support it yet,
  // and pages returned errors in the Workers runtime when it was on. Revisit when support lands.
  cacheComponents: false,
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
