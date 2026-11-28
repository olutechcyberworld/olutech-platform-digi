import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Default configuration. Caching bindings (R2, KV, D1) are added only if a later phase needs them.
export default defineCloudflareConfig();
