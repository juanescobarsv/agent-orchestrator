import type { MetadataRoute } from "next";

export const dynamic = "force-dynamic";

/** Matches the page metadata: only the public demo is open to crawlers. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules:
      process.env.PUBLIC_DEMO === "1"
        ? { userAgent: "*", allow: "/", disallow: "/api/" }
        : { userAgent: "*", disallow: "/" },
  };
}
