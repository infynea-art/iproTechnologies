import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.IPRO_BUILD_DIR || ".next",
  devIndicators: false,
  allowedDevOrigins: ["infynea.in"],
  async headers() {
    if (process.env.NODE_ENV !== "development") return [];
    return [{
      source: "/_next/static/:path*",
      headers: [
        { key: "Cache-Control", value: "private, no-store, no-transform" },
        { key: "Cloudflare-CDN-Cache-Control", value: "no-store" },
      ],
    }];
  },
  experimental: {
    agentFeedback: true,
    serverActions: { bodySizeLimit: "22mb" },
  },
  outputFileTracingExcludes: { "/**": ["./.data/**"] },
  outputFileTracingIncludes: {
    "/admin/administration": ["./scripts/stage-stock-workbook.py","./scripts/preview-stock-workbook.py"],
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
