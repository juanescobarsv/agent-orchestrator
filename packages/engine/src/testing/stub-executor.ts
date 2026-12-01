import {
  ExecutorError,
  type Handoff,
  type Plan,
  type TaskExecutor,
  type TaskInput,
  type Usage,
} from "@orchestrator/shared";

export type StubOptions = {
  plan?: Plan;
  delayMs?: number;
  usage?: Partial<Usage>;
  fail?: (input: TaskInput) => ExecutorError | undefined;
};

const citation = { documentId: "d1", passageId: "p1", quote: "q" };

function payloadFor(input: TaskInput, plan: Plan | undefined): Handoff {
  switch (input.task.role) {
    case "lead":
      if (!plan) throw new Error("stub executor has no plan");
      return plan;
    case "researcher":
      return {
        claims: [{ id: "c1", text: "claim", citations: [citation], provenance: "agent" }],
        dropped: [],
      };
    case "critic":
      return { verdicts: [{ claimId: "c1", verdict: "supported", rationale: "ok" }] };
    case "analyst":
      return { kind: "stub", rows: [{ text: "row", cites: [{ taskKey: "r", claimId: "c1" }] }] };
    case "synthesizer":
      return { title: "report", summary: "summary", sections: [], openQuestions: [] };
  }
}

export function createStubExecutor(options: StubOptions): TaskExecutor {
  const usage: Usage = {
    inputTokens: 100,
    outputTokens: 50,
    cachedTokens: 0,
    costUsd: 0.001,
    model: "stub",
    ...options.usage,
  };
  return async (input, signal) => {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, options.delayMs ?? 0);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
    if (signal.aborted) throw new ExecutorError("aborted");
    const failure = options.fail?.(input);
    if (failure) throw failure;
    return { payload: payloadFor(input, options.plan), usage };
  };
}
