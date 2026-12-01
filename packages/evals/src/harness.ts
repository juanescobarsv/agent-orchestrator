import {
  createExecutor,
  generateCorpus,
  TEMPLATE_REGISTRY,
  type CorpusTemplate,
  type LlmProvider,
} from "@orchestrator/ai";
import {
  ExecutorError,
  type Handoff,
  type Passage,
  type Role,
  type TaskInput,
} from "@orchestrator/shared";

export type Count = { k: number; n: number };
export type SuiteOutcome = { metrics: Record<string, Count>; errors: string[] };
export type EvalContext = { provider: LlmProvider };

const PLAN_TOKEN_BUDGET = 20_000;

export function taskInput(
  template: CorpusTemplate,
  role: Role,
  spec: unknown,
  deps: TaskInput["deps"] = [],
): TaskInput {
  const corpus = generateCorpus(template);
  const reference = TEMPLATE_REGISTRY[template].plan().tasks.find((t) => t.role === role);
  return {
    run: { id: "eval", template, corpusVersion: corpus.corpusVersion, scenarioId: "eval" },
    task: {
      key: role === "lead" ? "plan" : `${role}-1`,
      role,
      spec,
      tokenBudget:
        role === "lead" ? PLAN_TOKEN_BUDGET : (reference?.tokenBudget ?? PLAN_TOKEN_BUDGET),
      attemptNo: 1,
    },
    deps,
    passages: [],
  };
}

export async function runRole(provider: LlmProvider, input: TaskInput): Promise<Handoff> {
  const execute = createExecutor({ provider, models: { haiku: "haiku", sonnet: "sonnet" } });
  return (await execute(input, new AbortController().signal)).payload;
}

export const corpusPassages = (template: CorpusTemplate): Passage[] =>
  generateCorpus(template).documents.flatMap((d) =>
    d.passages.map((p) => ({ documentId: d.id, passageId: p.id, body: p.body })),
  );

export async function forEachCase<T>(
  cases: readonly T[],
  errors: string[],
  fn: (c: T) => Promise<void>,
  limit = 4,
): Promise<void> {
  const queue = [...cases];
  const worker = async () => {
    for (let c = queue.shift(); c !== undefined; c = queue.shift()) {
      const item = c;
      await fn(item)
        .catch(() => fn(item))
        .catch((error: unknown) => {
          errors.push(error instanceof ExecutorError ? error.code : String(error));
        });
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
}
