import { z } from "zod";

export const runStatus = z.enum(["pending", "running", "paused", "succeeded", "failed"]);
export type RunStatus = z.infer<typeof runStatus>;

export const isTerminal = (s: RunStatus): boolean => s === "succeeded" || s === "failed";
