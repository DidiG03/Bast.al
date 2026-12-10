import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Fully dynamic (root layout sets force-dynamic), so there is no ISR cache to
// put in R2. Add an incremental cache later only if a route becomes static.
export default defineCloudflareConfig();
