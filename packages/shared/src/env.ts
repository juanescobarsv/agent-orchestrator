import { z } from "zod";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const isLocalUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    const overridesHost = url.searchParams.has("host") || url.searchParams.has("hostaddr");
    return LOCAL_HOSTS.has(url.hostname) && !overridesHost;
  } catch {
    return false;
  }
};

const int = (def: number, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(min).max(max).default(def);

const envSchema = z
  .object({
    NODE_ENV: z.string().default("development"),
    VERCEL: z.string().optional(),
    DATABASE_URL: z.string().min(1).optional(),
    DATABASE_URL_TEST: z
      .string()
      .refine(isLocalUrl, "DATABASE_URL_TEST must point at localhost, 127.0.0.1 or [::1]")
      .optional(),
    RATE_LIMIT_DATABASE_URL: z.string().min(1).optional(),
    AI_PROVIDER: z.enum(["replay", "claude-cli", "fake"]).default("replay"),
    ENGINE_DRIVER: z.enum(["worker", "request"]).default("worker"),
    WORKER_CONCURRENCY: int(4, 1, 8),
    LEASE_MS: int(30000, 1),
    HEARTBEAT_MS: int(10000, 1),
    POLL_MS: int(250, 1),
    MAX_ATTEMPTS: int(3, 1),
    RUN_TOKEN_BUDGET: int(400000, 1),
    PROVIDER_TIMEOUT_MS: int(120000, 1),
    REPLAY_SPEED: z.coerce.number().min(0).default(0.15),
    DAILY_LLM_CALL_LIMIT: int(300),
    DAILY_EVAL_CALL_LIMIT: int(600),
    PUBLIC_DEMO: z
      .string()
      .optional()
      .transform((v) => v === "1"),
    RECORD: z
      .string()
      .optional()
      .transform((v) => v === "1"),
  })
  .superRefine((env, ctx) => {
    if (env.HEARTBEAT_MS * 2 > env.LEASE_MS) {
      ctx.addIssue({
        code: "custom",
        path: ["HEARTBEAT_MS"],
        message: "HEARTBEAT_MS must be at most half of LEASE_MS",
      });
    }
    if (env.AI_PROVIDER === "claude-cli" && env.VERCEL) {
      ctx.addIssue({
        code: "custom",
        path: ["AI_PROVIDER"],
        message: "claude-cli is refused when VERCEL is set",
      });
    }
    if (env.PUBLIC_DEMO && env.AI_PROVIDER !== "replay") {
      ctx.addIssue({
        code: "custom",
        path: ["AI_PROVIDER"],
        message: "PUBLIC_DEMO=1 requires AI_PROVIDER=replay",
      });
    }
    if (env.AI_PROVIDER === "fake" && env.NODE_ENV !== "test") {
      ctx.addIssue({
        code: "custom",
        path: ["AI_PROVIDER"],
        message: "fake is only allowed when NODE_ENV=test",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export const parseEnv = (source: Record<string, string | undefined> = process.env): Env =>
  envSchema.parse(Object.fromEntries(Object.entries(source).filter(([, v]) => v !== "")));

let cached: Env | undefined;
export const getEnv = (): Env => (cached ??= parseEnv());
