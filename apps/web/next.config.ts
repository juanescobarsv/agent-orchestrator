import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async headers() {
    // Private deployments are never indexed. The public demo deployment is indexable.
    if (process.env.PUBLIC_DEMO === "1") return [];
    return [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }];
  },
  turbopack: {
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
};

export default nextConfig;
