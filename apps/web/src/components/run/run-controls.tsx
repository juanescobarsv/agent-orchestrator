"use client";

import type { RunStatus } from "@orchestrator/shared";
import { useState, useTransition } from "react";
import { pauseRunAction, resumeRunAction, type ControlResult } from "@/app/_actions/runs";
import { buttonClass } from "@/components/ui/states";

export function RunControls({
  runId,
  status,
  onStatus,
  pause = pauseRunAction,
  resume = resumeRunAction,
}: {
  runId: string;
  status: RunStatus;
  onStatus: (status: RunStatus) => void;
  pause?: (runId: string) => Promise<ControlResult>;
  resume?: (runId: string) => Promise<ControlResult>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const run = (act: (runId: string) => Promise<ControlResult>) =>
    startTransition(async () => {
      const result = await act(runId);
      if ("error" in result) setError(result.error);
      else {
        setError(null);
        onStatus(result.status);
      }
    });
  const canPause = status === "running";
  const canResume = status === "pausing" || status === "paused";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={!canPause || pending}
        onClick={() => run(pause)}
        className={buttonClass()}
      >
        Pause
      </button>
      <button
        type="button"
        disabled={!canResume || pending}
        onClick={() => run(resume)}
        className={buttonClass()}
      >
        Resume
      </button>
      {error ? (
        <p role="alert" className="flex items-center gap-1 text-sm text-critical-fg">
          <span aria-hidden="true">✕</span>
          {error}
        </p>
      ) : null}
    </div>
  );
}
