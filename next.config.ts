import type { NextConfig } from "next";
// Relative on purpose: next.config.ts is loaded before the "@/" path alias exists.
import { securityHeaders } from "./src/lib/security/headers.ts";

const nextConfig: NextConfig = {
  /* config options here */
  async headers() {
    // Security headers on every response: pages (including the prerendered shells), the API proxy and Next's assets. See src/lib/security/headers.ts for the policy.
    return [{ source: "/:path*", headers: securityHeaders({ development: process.env.NODE_ENV === "development" }) }]
  },
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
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
