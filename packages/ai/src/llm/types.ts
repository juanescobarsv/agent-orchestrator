import type { ErrorCode, Role } from "@orchestrator/shared";

export type ProviderName = "replay" | "claude-cli" | "fake";

export interface LlmMessage {
  role: "user" | "assistant";
  content: string;
}

export interface LlmRequest {
  role: Role;
  model: string;
  promptVersion: string;
  system: string;
  messages: LlmMessage[];
  maxOutputTokens: number;
  runId?: string;
  taskKey?: string;
  attemptNo?: number;
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface LlmResponse {
  text: string;
  usage: LlmUsage;
  model: string;
  provider: ProviderName;
  latencyMs: number;
}

export interface LlmProvider {
  readonly name: ProviderName;
  readonly live: boolean;
  complete(req: LlmRequest, signal?: AbortSignal): Promise<LlmResponse>;
}

export class LlmError extends Error {
  readonly usage: LlmUsage | null;

  constructor(
    readonly code: ErrorCode,
    message: string = code,
    options?: { cause?: unknown; usage?: LlmUsage },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.usage = options?.usage ?? null;
    this.name = "LlmError";
  }
}
