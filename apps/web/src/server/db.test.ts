// @vitest-environment node
import { once } from "node:events";
import net, { type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ DATABASE_URL: "", PUBLIC_DEMO: true }));
vi.mock("@orchestrator/shared", async (orig) => ({
  ...(await orig<typeof import("@orchestrator/shared")>()),
  getEnv: () => env,
}));

import { getPool, pingDb } from "./db";

/** Longer than the 3 s connect timeout that failed in production while Neon was waking. */
const WAKE_MS = 4_500;

describe.skipIf(!process.env.DATABASE_URL_TEST)("web database pool", () => {
  let proxy: net.Server;
  const sockets = new Set<net.Socket>();

  beforeAll(async () => {
    const target = new URL(process.env.DATABASE_URL_TEST as string);
    // Accepts at once and passes nothing on until the wake time is over, like a suspended compute.
    proxy = net.createServer((client) => {
      sockets.add(client);
      client.on("error", () => undefined);
      client.pause();
      setTimeout(() => {
        if (client.destroyed) return;
        const server = net.connect(Number(target.port || 5432), target.hostname);
        sockets.add(server);
        server.on("error", () => client.destroy());
        client.pipe(server).pipe(client);
      }, WAKE_MS);
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const url = new URL(target);
    url.hostname = "127.0.0.1";
    url.port = String((proxy.address() as AddressInfo).port);
    env.DATABASE_URL = url.toString();
  });

  afterAll(async () => {
    await getPool().end();
    for (const s of sockets) s.destroy();
    proxy.close();
  });

  it("waits for a suspended database to wake on the first query", async () => {
    await expect(pingDb()).resolves.toBeUndefined();
  }, 20_000);
});
