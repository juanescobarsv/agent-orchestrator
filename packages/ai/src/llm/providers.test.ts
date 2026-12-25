import { chmod, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ErrorCode } from "@orchestrator/shared";
import {
  createClaudeCliProvider,
  createFakeProvider,
  createReplayProvider,
  LlmError,
  replayKey,
  type LlmProvider,
  type LlmRequest,
} from ".";

const OK_JSON = JSON.stringify({
  result: "stub reply",
  usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3 },
  modelUsage: { "stub-sonnet": {} },
});

const contractRequest = (over: Partial<LlmRequest> = {}): LlmRequest => ({
  role: "researcher",
  model: "haiku",
  promptVersion: "v1",
  system: "You are a test system prompt.",
  messages: [{ role: "user", content: "hello" }],
  maxOutputTokens: 256,
  ...over,
});

interface ContractSubject {
  provider: LlmProvider;
  failing: LlmProvider;
  failureCode: ErrorCode;
}

function runProviderContract(label: string, make: () => Promise<ContractSubject>) {
  describe(`provider contract: ${label}`, () => {
    it("returns text, integer usage and its own name", async () => {
      const { provider } = await make();
      const res = await provider.complete(contractRequest());
      expect(res.provider).toBe(provider.name);
      expect(typeof res.text).toBe("string");
      for (const n of Object.values(res.usage)) expect(Number.isInteger(n) && n >= 0).toBe(true);
      expect(res.latencyMs).toBeGreaterThanOrEqual(0);
    });

    it("throws a typed LlmError with the mapped code on failure", async () => {
      const { failing, failureCode } = await make();
      const err = await failing.complete(contractRequest()).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(LlmError);
      expect((err as LlmError).code).toBe(failureCode);
    });
  });
}

const usage = { inputTokens: 1, outputTokens: 2, cachedTokens: 0 };
runProviderContract("fake", async () => ({
  provider: createFakeProvider(["x"]),
  failing: createFakeProvider([new LlmError("timeout")]),
  failureCode: "timeout",
}));
runProviderContract("replay", async () => ({
  provider: createReplayProvider({
    recordings: {
      [replayKey(contractRequest())]: { text: "x", usage, model: "haiku", latencyMs: 0 },
    },
  }),
  failing: createReplayProvider({ recordings: {} }),
  failureCode: "replay_miss",
}));

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "cli-stub-"));
});

async function stub(name: string, body: string): Promise<string> {
  const file = join(dir, name);
  await writeFile(file, `#!/bin/sh\n${body}\n`, "utf8");
  await chmod(file, 0o755);
  return file;
}

const provider = (binary: string, timeoutMs = 10_000, env: Record<string, string> = {}) =>
  createClaudeCliProvider({ binary, timeoutMs, env: { PATH: process.env.PATH, ...env } });
const req: LlmRequest = contractRequest();
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: LlmError) => e.code,
  );

describe("claude-cli against a stub binary", () => {
  runProviderContract("claude-cli", async () => ({
    provider: provider(await stub("ok.sh", `cat >/dev/null; printf '%s' '${OK_JSON}'`)),
    failing: provider(await stub("fail.sh", "exit 3")),
    failureCode: "non_zero_exit",
  }));

  it("maps success usage and model", async () => {
    const res = await provider(
      await stub("u.sh", `cat >/dev/null; printf '%s' '${OK_JSON}'`),
    ).complete(req);
    expect(res).toMatchObject({
      text: "stub reply",
      model: "stub-sonnet",
      usage: { inputTokens: 10, outputTokens: 5, cachedTokens: 3 },
    });
  });

  it("maps non-zero exit, rate-limit text and a missing binary", async () => {
    expect(await code(provider(await stub("x.sh", "exit 2")).complete(req))).toBe("non_zero_exit");
    const limited = await stub("rl.sh", "echo 'Error: rate limit reached' >&2; exit 1");
    expect(await code(provider(limited).complete(req))).toBe("rate_limited");
    expect(await code(provider(join(dir, "absent")).complete(req))).toBe("cli_missing");
  });

  it("falls back to the parent environment, so a binary is found on PATH", async () => {
    const bin = await stub("on-path.sh", `cat >/dev/null; printf '%s' '${OK_JSON}'`);
    const before = process.env.PATH;
    process.env.PATH = `${dir}:${before}`;
    try {
      const res = await createClaudeCliProvider({
        binary: "on-path.sh",
        timeoutMs: 10_000,
      }).complete(req);
      expect(res.text).toBe("stub reply");
    } finally {
      process.env.PATH = before;
    }
    expect(bin).toContain("on-path.sh");
  });

  it("keeps stderr out of the error message", async () => {
    const leak = ["sk", "ant", "leak"].join("-");
    const bin = await stub("leak.sh", `echo ${leak} >&2; exit 4`);
    const err = await provider(bin)
      .complete(req)
      .catch((e: unknown) => e);
    expect((err as LlmError).message).not.toContain(leak);
  });

  it("rejects non-JSON output as invalid_output", async () => {
    expect(
      await code(provider(await stub("bad.sh", "cat >/dev/null; echo nope")).complete(req)),
    ).toBe("invalid_output");
  });

  it("passes tools-off flags and no database variable to the child", async () => {
    const argsFile = join(dir, "args.txt");
    const envFile = join(dir, "env.txt");
    const bin = await stub(
      "spy.sh",
      `printf '%s\\n' "$@" > ${argsFile}; env > ${envFile}; cat >/dev/null; printf '%s' '${OK_JSON}'`,
    );
    await provider(bin, 10_000, {
      DATABASE_URL_TEST: "postgres://x.invalid/db",
      LANG: "C",
      ANTHROPIC_API_KEY: "x",
    }).complete(req);
    const args = (await readFile(argsFile, "utf8")).split("\n");
    const valueOf = (flag: string) => args[args.indexOf(flag) + 1];
    expect(args.indexOf("--tools")).toBeGreaterThanOrEqual(0);
    expect(valueOf("--tools")).toBe("");
    expect(args.indexOf("--setting-sources")).toBeGreaterThanOrEqual(0);
    expect(valueOf("--setting-sources")).toBe("");
    expect(valueOf("--model")).toBe("haiku");
    for (const flag of ["--strict-mcp-config", "--no-session-persistence"]) {
      expect(args).toContain(flag);
    }
    const env = await readFile(envFile, "utf8");
    expect(env).toContain("PATH=");
    expect(env).toContain("LANG=C");
    expect(env).not.toMatch(/DATABASE_URL|ANTHROPIC_/);
  });

  it("times out and kills the process group", async () => {
    const pidFile = join(dir, "pid.txt");
    const bin = await stub("slow.sh", `sleep 30 & echo $! > ${pidFile}; wait`);
    expect(await code(provider(bin, 2_000).complete(req))).toBe("timeout");
    const pid = Number((await readFile(pidFile, "utf8")).trim());
    expect(pid).toBeGreaterThan(0);
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow("ESRCH"), 10_000);
  }, 15_000);
});
