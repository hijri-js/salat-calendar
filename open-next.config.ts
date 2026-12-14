import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/**
 * OpenNext adapter config. Every page is prerendered at build time and
 * nothing is revalidated, so no incremental cache is configured. Prayer
 * timings use their own cache (src/lib/prayer-data/cache.ts).
 */
export default defineCloudflareConfig();
