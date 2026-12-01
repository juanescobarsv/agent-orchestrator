import { runStatus } from "@orchestrator/shared";

export default function Home() {
  return (
    <main className="p-8">
      <h1 className="text-xl font-semibold">Agent Orchestrator</h1>
      <p className="text-text-2">Run states: {runStatus.options.join(", ")}</p>
    </main>
  );
}
