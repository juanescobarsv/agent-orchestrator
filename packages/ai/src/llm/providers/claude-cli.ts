import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { LlmError, type LlmProvider, type LlmRequest } from "../types";

export const CHILD_ENV_ALLOWLIST = [
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "LC_ALL",
  "TMPDIR",
  "TERM",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "CLAUDE_CONFIG_DIR",
] as const;

const RATE_LIMITED = /rate.?limit|usage limit|too many requests|overloaded|\b429\b/i;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

export function buildChildEnv(source: Record<string, string | undefined>): Record<string, string> {
  const allowed: readonly string[] = CHILD_ENV_ALLOWLIST;
  return Object.fromEntries(
    Object.entries(source).filter(
      (e): e is [string, string] => e[1] !== undefined && allowed.includes(e[0]),
    ),
  );
}

export function buildClaudeArgs(model: string, systemPromptFile: string): string[] {
  return [
    "-p",
    "--model",
    model,
    "--output-format",
    "json",
    "--tools",
    "",
    "--strict-mcp-config",
    "--disallowedTools",
    "mcp__*",
    "--setting-sources",
    "",
    "--no-session-persistence",
    "--disable-slash-commands",
    "--max-turns",
    "1",
    "--system-prompt-file",
    systemPromptFile,
  ];
}

const cliResultSchema = z.object({
  is_error: z.boolean().optional(),
  result: z.string(),
  usage: z.object({
    input_tokens: z.number().default(0),
    output_tokens: z.number().default(0),
    cache_read_input_tokens: z.number().nullish(),
    cache_creation_input_tokens: z.number().nullish(),
  }),
  modelUsage: z.record(z.string(), z.unknown()).optional(),
});

export interface ClaudeCliConfig {
  binary?: string;
  timeoutMs: number;
  env?: Record<string, string | undefined>;
}

function renderPrompt(req: LlmRequest): string {
  const only = req.messages[0];
  if (req.messages.length === 1 && only?.role === "user") return only.content;
  const nonce = crypto.randomUUID();
  const turns = req.messages.map(
    (m) => `<turn-${nonce} role="${m.role}">\n${m.content}\n</turn-${nonce}>`,
  );
  return `Turns are delimited by turn-${nonce}. Reply as the assistant to the last user turn.\n\n${turns.join("\n")}`;
}

interface Exit {
  stdout: string;
  stderr: string;
  code: number | null;
}

function runChild(
  binary: string,
  args: string[],
  opts: { cwd: string; env: Record<string, string>; stdin: string; timeoutMs: number },
  signal?: AbortSignal,
): Promise<Exit> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(binary, args, { cwd: opts.cwd, env: opts.env, shell: false, detached: true });
    } catch (cause) {
      reject(new LlmError("cli_missing", "claude CLI could not be started", { cause }));
      return;
    }
    let stdout = "";
    let stderr = "";
    let settled = false;
    const killGroup = () => {
      try {
        process.kill(-(child.pid as number), "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const fail = (err: LlmError) => {
      killGroup();
      finish(() => reject(err));
    };
    const onAbort = () => fail(new LlmError("aborted"));
    const timer = setTimeout(
      () => fail(new LlmError("timeout", `claude CLI exceeded ${opts.timeoutMs} ms`)),
      opts.timeoutMs,
    );
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    child.stdout?.setEncoding("utf8").on("data", (d: string) => {
      stdout += d;
      if (stdout.length > MAX_OUTPUT_BYTES)
        fail(new LlmError("invalid_output", "output too large"));
    });
    child.stderr?.setEncoding("utf8").on("data", (d: string) => {
      stderr = (stderr + d).slice(0, 4096);
    });
    child.on("error", (cause) => {
      const missing = (cause as NodeJS.ErrnoException).code === "ENOENT";
      const code = missing ? "cli_missing" : "non_zero_exit";
      finish(() => reject(new LlmError(code, `claude CLI failed to start (${binary})`, { cause })));
    });
    child.on("close", (code) => finish(() => resolve({ stdout, stderr, code })));
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(opts.stdin);
  });
}

export function createClaudeCliProvider(config: ClaudeCliConfig): LlmProvider {
  const binary = config.binary ?? "claude";
  return {
    name: "claude-cli",
    live: true,
    async complete(req, signal) {
      const started = Date.now();
      const cwd = await mkdtemp(join(tmpdir(), "orchestrator-claude-"));
      try {
        const systemFile = join(cwd, "system.txt");
        await writeFile(systemFile, req.system, "utf8");
        const exit = await runChild(
          binary,
          buildClaudeArgs(req.model, systemFile),
          {
            cwd,
            env: buildChildEnv(config.env ?? process.env),
            stdin: renderPrompt(req),
            timeoutMs: config.timeoutMs,
          },
          signal,
        );
        if (RATE_LIMITED.test(exit.stderr) && exit.code !== 0) {
          throw new LlmError("rate_limited", "claude CLI reported a rate limit");
        }
        if (exit.code !== 0) {
          throw new LlmError("non_zero_exit", `claude CLI exited ${exit.code}`);
        }
        const parsed = cliResultSchema.safeParse(safeJson(exit.stdout));
        if (!parsed.success) throw new LlmError("invalid_output", "claude CLI output not JSON");
        const { result, usage, is_error, modelUsage } = parsed.data;
        if (is_error) {
          const code = RATE_LIMITED.test(result) ? "rate_limited" : "non_zero_exit";
          throw new LlmError(code, "claude CLI reported an error result");
        }
        return {
          text: result,
          usage: {
            inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0),
            outputTokens: usage.output_tokens,
            cachedTokens: usage.cache_read_input_tokens ?? 0,
          },
          model: Object.keys(modelUsage ?? {})[0] ?? req.model,
          provider: "claude-cli",
          latencyMs: Date.now() - started,
        };
      } finally {
        await rm(cwd, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
