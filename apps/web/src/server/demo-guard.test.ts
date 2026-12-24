// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { proxy } from "@/proxy";
import { NextRequest } from "next/server";
import { isDemoAllowed, isDemoMode } from "./demo-guard";

const APP = fileURLToPath(new URL("../app", import.meta.url));
const ID = "11111111-1111-4111-8111-111111111111";

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const routeFiles = walk(APP).filter((f) => /[/\\]route\.ts$/.test(f));
const urlOf = (file: string) =>
  "/" +
  relative(APP, file)
    .split(sep)
    .slice(0, -1)
    .map((seg) => seg.replace(/^\[.+\]$/, ID))
    .join("/");

const call = async (method: string, path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(`http://localhost:3000${path}`, { method, headers }));

describe("demo guard", () => {
  afterEach(() => {
    delete process.env.PUBLIC_DEMO;
  });

  it("finds the route handlers it is meant to cover", () => {
    expect(routeFiles.map(urlOf).sort()).toEqual(
      [
        "/api/demo/reset",
        "/api/health",
        "/api/replay",
        `/api/runs/${ID}/drain`,
        `/api/runs/${ID}/live`,
      ].sort(),
    );
  });

  it("denies every mutating method on every route handler with 403 demo_read_only", async () => {
    process.env.PUBLIC_DEMO = "1";
    for (const file of routeFiles) {
      const exported = [
        ...readFileSync(file, "utf8").matchAll(
          /export (?:async function|const|function) ([A-Z]+)\b/g,
        ),
      ].map((m) => m[1] as string);
      const mutating = exported.filter((m) => m !== "GET" && m !== "HEAD");
      if (file.includes("drain") || file.includes("reset")) expect(mutating).toContain("POST");
      for (const method of [...mutating, "POST", "PUT", "PATCH", "DELETE"]) {
        const res = await call(method, urlOf(file));
        expect(res.status, `${method} ${urlOf(file)}`).toBe(403);
        expect(await res.json()).toEqual({ error: "demo_read_only" });
      }
    }
  });

  it("denies a server action POST to any page and the marker header on a GET", async () => {
    process.env.PUBLIC_DEMO = "1";
    for (const path of ["/", `/runs/${ID}`, `/runs/${ID}/report`]) {
      const res = await call("POST", path, {
        "next-action": "abc123",
        "content-type": "text/plain",
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "demo_read_only" });
    }
    expect((await call("GET", "/", { "next-action": "abc123" })).status).toBe(403);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect((await call(method, `/runs/${ID}`)).status, method).toBe(403);
    }
  });

  it("allows the read routes and pages", async () => {
    process.env.PUBLIC_DEMO = "1";
    for (const path of [
      "/",
      `/runs/${ID}`,
      `/runs/${ID}/report`,
      `/runs/${ID}/telemetry`,
      `/runs/${ID}/tasks/researcher-1`,
      "/api/health",
      "/api/replay?scenario=market-demo",
      `/api/runs/${ID}/live`,
      "/icon.svg",
      "/robots.txt",
    ]) {
      const res = await call("GET", path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("x-middleware-next")).toBe("1");
    }
  });

  it("denies an unlisted read path by default", async () => {
    process.env.PUBLIC_DEMO = "1";
    for (const path of ["/api/new-thing", "/admin", `/api/runs/${ID}/export`, "/api/demo/reset"]) {
      expect((await call("GET", path)).status, path).toBe(403);
    }
  });

  it("changes nothing when the mode is off", async () => {
    for (const [method, path] of [
      ["POST", "/api/demo/reset"],
      ["POST", `/api/runs/${ID}/drain`],
      ["POST", "/"],
      ["GET", "/api/new-thing"],
    ] as const) {
      const res = await call(method, path, { "next-action": "abc123" });
      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-next")).toBe("1");
    }
    process.env.PUBLIC_DEMO = "0";
    expect((await call("POST", "/api/demo/reset")).headers.get("x-middleware-next")).toBe("1");
  });

  it("rejects an oversized or unparseable body length on an allowed read, and allows a small one", async () => {
    process.env.PUBLIC_DEMO = "1";
    const big = await call("GET", "/api/health", { "content-length": "1025" });
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: "payload_too_large" });
    expect((await call("GET", "/api/health", { "content-length": "abc" })).status).toBe(413);
    expect((await call("GET", "/api/health", { "content-length": "1024" })).status).toBe(200);
    expect((await call("GET", "/api/health")).status).toBe(200);
  });

  it("isDemoMode is on only for the exact value 1", () => {
    expect(isDemoMode({ PUBLIC_DEMO: "1" })).toBe(true);
    for (const v of [undefined, "", "0", "true", "yes"])
      expect(isDemoMode({ PUBLIC_DEMO: v })).toBe(false);
    expect(isDemoAllowed("GET", "/", new Headers())).toBe(true);
  });
});

describe("server actions inventory", () => {
  it("lists every exported server action so a new one forces a review of this guard", () => {
    const actionFiles = walk(APP).filter((f) => /^"use server"/.test(readFileSync(f, "utf8")));
    const actions = actionFiles
      .flatMap((f) =>
        [...readFileSync(f, "utf8").matchAll(/export async function (\w+)/g)].map(
          (m) => m[1] as string,
        ),
      )
      .sort();
    expect(actions).toEqual([
      "editCheckpointAction",
      "pauseRunAction",
      "resumeRunAction",
      "startRun",
    ]);
  });
});
