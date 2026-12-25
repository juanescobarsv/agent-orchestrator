import { request as httpRequest } from "node:http";
import { expect, test, withStack } from "./harness";

const stack = withStack({ worker: false });

/** Sends a raw request, because fetch and Playwright do not let a caller choose the Host header. */
const statusFor = (method: string, path: string, host: string) =>
  new Promise<number | undefined>((resolve, reject) => {
    const req = httpRequest(
      `${stack.origin}${path}`,
      { method, headers: { host, origin: `http://${host}` } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end();
  });

test("home page loads with the security headers", async ({ page }) => {
  const res = await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Runs" })).toBeVisible();
  const headers = res?.headers() ?? {};
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-powered-by"]).toBeUndefined();
});

test("the local app answers only to a loopback host name", async () => {
  const { port } = new URL(stack.origin);
  for (const path of ["/", "/api/health"]) {
    expect(await statusFor("GET", path, `localhost:${port}`), path).toBe(200);
    expect(await statusFor("GET", path, `app.example:${port}`), path).toBe(403);
  }
  for (const path of ["/", "/favicon.ico"])
    expect(await statusFor("POST", path, `app.example:${port}`), path).toBe(403);
});
