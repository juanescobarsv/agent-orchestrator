import type { ErrorCode } from "@orchestrator/shared";
import { LlmError, type LlmProvider } from "./types";

export interface BudgetGuard {
  reserve(): Promise<boolean>;
}

export interface Fault {
  taskKey: string;
  attemptNo: number;
  code: ErrorCode;
}

export function withBudget(inner: LlmProvider, guard: BudgetGuard): LlmProvider {
  return {
    name: inner.name,
    live: inner.live,
    async complete(req, signal) {
      if (inner.live && !(await guard.reserve())) {
        throw new LlmError("daily_limit", "daily live-call limit reached");
      }
      return inner.complete(req, signal);
    },
  };
}

export function withFaults(inner: LlmProvider, faults: readonly Fault[]): LlmProvider {
  return {
    name: inner.name,
    live: inner.live,
    async complete(req, signal) {
      const fault = faults.find((f) => f.taskKey === req.taskKey && f.attemptNo === req.attemptNo);
      if (fault) throw new LlmError(fault.code, `injected fault: ${fault.code}`);
      return inner.complete(req, signal);
    },
  };
}
