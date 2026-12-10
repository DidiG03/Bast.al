/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // pixi-reels (the Casino's reels) can play Spine animations through an optional
  // add-on that needs a paid Spine licence. We don't install or use it, and
  // pixi-reels copes with it missing; this stops the build looking for it.
  // Turbopack (the default builder) can't map a package to nothing: an empty module stands in.
  turbopack: { resolveAlias: { "@esotericsoftware/spine-pixi-v8": "./lib/empty-module.js" } },
  webpack(config) {
    config.resolve.alias = { ...config.resolve.alias, "@esotericsoftware/spine-pixi-v8": false };
    return config;
  },
  // Short and old addresses still in links, bookmarks and old notifications.
  async redirects() {
    return [
      // Apex → www. Both hostnames are attached to the same Worker (see MIGRATION.md).
      // permanent is a 308. Local and preview hosts do not match, so they are left alone.
      { source: "/", has: [{ type: "host", value: "shtatat.al" }], destination: "https://www.shtatat.al/", permanent: true },
      { source: "/:path+", has: [{ type: "host", value: "shtatat.al" }], destination: "https://www.shtatat.al/:path+", permanent: true },
      { source: "/casino", destination: "/dashboard/casino", permanent: false },
      // Game pages only (/casino/mines): the casino's pictures live under /casino/ in public/ and must not be redirected.
      { source: "/casino/:game([a-z-]+)", destination: "/dashboard/casino/:game", permanent: false },
      // The live list: /live and /dashboard/live (asked for by old links and prefetches) open it.
      { source: "/live", destination: "/dashboard/bet?day=live", permanent: false },
      { source: "/dashboard/live", destination: "/dashboard/bet?day=live", permanent: false },
      { source: "/dashboard/prices", destination: "/dashboard/odds", permanent: false },
      { source: "/dashboard/prices/:path*", destination: "/dashboard/odds", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://clerk.shtatat.al https://*.clerk.accounts.dev https://*.clerk.com",
              "worker-src 'self' blob:",
              "child-src 'self' blob:",
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              // Games keep their clips in memory once loaded and play them from blob: addresses, which only the
              // page's own scripts can make.
              "media-src 'self' blob:",
              "font-src 'self' data:",
              "connect-src 'self' http://localhost:4000 https://clerk.shtatat.al https://*.protect.clerk.com:* https://clerk-telemetry.com https://*.clerk.accounts.dev https://*.clerk.com https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://*.ingest.de.sentry.io",
              "frame-src 'self' https://sportscore.com https://*.sportscore.com https://clerk.shtatat.al https://*.clerk.accounts.dev https://*.clerk.com",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};
export default nextConfig;
