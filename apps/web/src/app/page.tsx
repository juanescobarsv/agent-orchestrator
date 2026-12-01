import { RUN_STATUSES } from "@orchestrator/shared";

export default function Home() {
  return (
    <main className="p-8">
      <h1 className="text-xl font-semibold">Agent Orchestrator</h1>
      <p className="text-text-2">Run states: {RUN_STATUSES.join(", ")}</p>
    </main>
  );
}
