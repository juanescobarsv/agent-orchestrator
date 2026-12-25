// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import nextConfig from "../next.config";

const headersFor = async () => {
  const rules = (await nextConfig.headers?.()) ?? [];
  expect(rules.map((r) => r.source)).toEqual(["/:path*"]);
  return Object.fromEntries(rules.flatMap((r) => r.headers).map((h) => [h.key, h.value]));
};

describe("response headers", () => {
  afterEach(() => {
    delete process.env.PUBLIC_DEMO;
  });

  it.each(["1", undefined])("sends the security headers with PUBLIC_DEMO=%s", async (demo) => {
    if (demo) process.env.PUBLIC_DEMO = demo;
    const headers = await headersFor();
    expect(headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["X-Robots-Tag"]).toBe(demo ? undefined : "noindex, nofollow");
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
