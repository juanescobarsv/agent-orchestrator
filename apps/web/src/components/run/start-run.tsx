"use client";

import { useActionState } from "react";
import { startRun, type StartRunState } from "@/app/_actions/runs";
import { buttonClass } from "@/components/ui/states";

export type ScenarioOption = { id: string; label: string };

export function StartRun({ scenarios }: { scenarios: readonly ScenarioOption[] }) {
  const [state, action, pending] = useActionState<StartRunState, FormData>(startRun, null);
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-xs text-fg-2">
        Scenario
        <select
          name="scenarioId"
          required
          className="min-h-11 rounded-control border border-line-strong bg-surface px-2 text-sm text-fg md:min-h-8"
        >
          {scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label} ({s.id})
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        disabled={pending || scenarios.length === 0}
        className={buttonClass("primary")}
      >
        {pending ? "Starting" : "Start run"}
      </button>
      {state?.error ? (
        <p role="alert" className="flex items-center gap-1 text-sm text-critical-fg">
          <span aria-hidden="true">✕</span>
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
