/**
 * Says what the times of a run mean. Replayed runs compress model latency (REPLAY_SPEED); recorded
 * runs keep it. A live run needs no note.
 */
export function timingNote(runProvider: string, appProvider: string): string | null {
  if (runProvider === "replay")
    return "Replay speed: recorded model output is played back faster than the model answered, so these times are not model latency or a speedup measurement.";
  if (appProvider === "replay")
    return "Recorded run: times include the model latency measured when each reply was recorded. The benchmarked speedup is in docs/evals.md.";
  return null;
}
