import { buttonClass } from "@/components/ui/states";
import type { ScenarioOption } from "./start-run";

export function ReplayPicker({ scenarios }: { scenarios: readonly ScenarioOption[] }) {
  return (
    <form action="/api/replay" method="get" className="flex flex-wrap items-end gap-3">
      <label className="flex min-w-0 max-w-full flex-col gap-1 text-xs text-fg-2">
        Recorded scenario
        <select
          name="scenario"
          required
          className="min-h-11 w-full max-w-full rounded-control border border-line-strong bg-surface px-2 text-sm text-fg md:min-h-8"
        >
          {scenarios.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label} ({s.id})
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className={buttonClass("primary")}>
        Replay run
      </button>
      <p className="basis-full text-xs text-fg-2">
        This public demo replays recorded examples. Nothing runs live.
      </p>
    </form>
  );
}
