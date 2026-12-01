import { parseEnv, type Env } from "@orchestrator/shared";

export type EngineConfig = {
  leaseMs: number;
  heartbeatMs: number;
  pollMs: number;
  maxAttempts: number;
  runTokenBudget: number;
  backoffMs: readonly number[];
  backoffJitter: number;
  planTokenBudget: number;
};

export const DEFAULT_BACKOFF_MS = [2_000, 10_000, 30_000] as const;

export function engineConfigFrom(env: Env, overrides: Partial<EngineConfig> = {}): EngineConfig {
  return {
    leaseMs: env.LEASE_MS,
    heartbeatMs: env.HEARTBEAT_MS,
    pollMs: env.POLL_MS,
    maxAttempts: env.MAX_ATTEMPTS,
    runTokenBudget: env.RUN_TOKEN_BUDGET,
    backoffMs: DEFAULT_BACKOFF_MS,
    backoffJitter: 0.2,
    planTokenBudget: 20_000,
    ...overrides,
  };
}

export const loadEngineConfig = (overrides: Partial<EngineConfig> = {}): EngineConfig =>
  engineConfigFrom(parseEnv(), overrides);

export function backoffDelayMs(
  config: EngineConfig,
  attemptNo: number,
  random: () => number = Math.random,
): number {
  const base = config.backoffMs[Math.min(attemptNo, config.backoffMs.length) - 1] ?? 0;
  return Math.round(base * (1 + (random() * 2 - 1) * config.backoffJitter));
}
