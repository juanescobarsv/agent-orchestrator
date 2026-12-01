import type { z } from "zod";
import {
  ExecutorError,
  type Handoff,
  type Role,
  type TaskExecutor,
  type TaskInput,
  type Usage,
} from "@orchestrator/shared";
import { completeStructured, LlmError, type LlmProvider, type LlmUsage } from "../llm";
import { costUsd } from "../ops";
import { canaryFor, nonceFor, PROMPT_VERSIONS, systemPrompt } from "./prompt";
import { analyst } from "./roles/analyst";
import { critic } from "./roles/critic";
import { lead } from "./roles/lead";
import { researcher } from "./roles/researcher";
import { synthesizer } from "./roles/synthesizer";

export interface RoleAgent {
  model: "haiku" | "sonnet";
  maxOutputTokens: number;
  prepare(
    input: TaskInput,
    nonce: string,
  ): {
    user: string;
    schema: z.ZodType;
    finalize(data: unknown): Handoff;
    fallback?(): Handoff;
    /** The handoff when there is nothing to ask the model, so no call is made. */
    empty?: Handoff;
  };
}

const AGENTS: Record<Role, RoleAgent> = { lead, researcher, critic, analyst, synthesizer };

const ZERO: LlmUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };

export function createExecutor(deps: {
  provider: LlmProvider;
  models: Record<RoleAgent["model"], string>;
}): TaskExecutor {
  return async (input, signal) => {
    const role = input.task.role;
    const agent = AGENTS[role];
    const model = deps.models[agent.model];
    const toUsage = (u: LlmUsage): Usage => ({ ...u, costUsd: costUsd(model, u), model });

    let total = ZERO;
    let calls = 0;
    const metered: LlmProvider = {
      name: deps.provider.name,
      live: deps.provider.live,
      async complete(req, sig) {
        if (sig?.aborted) throw new LlmError("aborted");
        const res = await deps.provider.complete(req, sig);
        calls++;
        total = {
          inputTokens: total.inputTokens + res.usage.inputTokens,
          outputTokens: total.outputTokens + res.usage.outputTokens,
          cachedTokens: total.cachedTokens + res.usage.cachedTokens,
        };
        if (total.inputTokens + total.outputTokens > input.task.tokenBudget) {
          throw new LlmError("budget_exceeded", "task token budget exceeded", { usage: total });
        }
        return res;
      },
    };

    const canary = canaryFor(input.run);
    const { user, schema, finalize, fallback, empty } = agent.prepare(input, nonceFor(input.run));
    if (empty) return { payload: empty, usage: toUsage(ZERO) };
    try {
      const { data, usage } = await completeStructured(
        metered,
        {
          role,
          model,
          promptVersion: PROMPT_VERSIONS[role],
          system: systemPrompt(role, canary),
          messages: [{ role: "user", content: user }],
          maxOutputTokens: agent.maxOutputTokens,
          runId: input.run.id,
          taskKey: input.task.key,
          attemptNo: input.task.attemptNo,
        },
        schema,
        signal,
      );
      return { payload: finalize(data), usage: toUsage(usage) };
    } catch (error) {
      const code = signal.aborted ? "aborted" : error instanceof LlmError ? error.code : null;
      if (!code) throw error;
      const spent = (error instanceof LlmError && error.usage) || (calls ? total : null);
      if (code === "invalid_output" && fallback && spent)
        return { payload: fallback(), usage: toUsage(spent) };
      throw new ExecutorError(code, spent ? toUsage(spent) : null);
    }
  };
}
