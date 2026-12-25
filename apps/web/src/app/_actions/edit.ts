"use server";

import { curatedEditsFor } from "@orchestrator/ai";
import {
  editCheckpoint,
  getEditContext,
  RunRejection,
  type RejectionCode,
} from "@orchestrator/engine";
import { findingSchema } from "@orchestrator/shared";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { MAX_PAYLOAD_CHARS } from "@/components/edit/limits";
import { getDb } from "@/server/db";

const editInputSchema = z
  .strictObject({
    runId: z.uuid(),
    taskKey: z.string().min(1).max(100),
    baseVersion: z.int().positive(),
    curatedId: z.string().min(1).max(100).optional(),
    payloadJson: z.string().min(1).max(MAX_PAYLOAD_CHARS).optional(),
  })
  .refine((v) => (v.curatedId === undefined) !== (v.payloadJson === undefined), {
    message: "send either a curated edit or a payload",
  });

export type EditFailure =
  | RejectionCode
  | "invalid_input"
  | "free_text_disabled"
  | "unknown_curated_edit"
  | "curated_edit_used";
export type EditState =
  | { ok: true; version: number; invalidated: string[] }
  | { ok: false; code: EditFailure; message: string };

const MESSAGES: Record<EditFailure, string> = {
  invalid_status: "The run must be paused before a finding can be edited.",
  invalid_task: "This task has no editable checkpoint.",
  invalid_payload: "The payload does not match the schema.",
  not_found: "Run or task not found.",
  conflict:
    "This checkpoint changed after you opened it. Copy your changes, reload the page and edit the new version.",
  invalid_input: "The edit request is malformed or too large.",
  free_text_disabled: "Free-text edits need claude-cli.",
  unknown_curated_edit: "That curated edit is not offered for this task.",
  edit_limit: "This run already used its one curated edit.",
  curated_edit_used: "This run already used its one curated edit.",
};

const fail = (code: EditFailure, message = MESSAGES[code]): EditState => ({
  ok: false,
  code,
  message,
});

export async function editCheckpointAction(input: unknown): Promise<EditState> {
  const parsed = editInputSchema.safeParse(input);
  if (!parsed.success) return fail("invalid_input");
  const { runId, taskKey, baseVersion, curatedId, payloadJson } = parsed.data;
  const db = getDb();
  const ctx = await getEditContext(db, runId, taskKey);
  if (!ctx) return fail("not_found");

  let payload: unknown;
  let maxHumanEdits: number | undefined;
  if (ctx.run.provider === "replay") {
    if (curatedId === undefined) return fail("free_text_disabled");
    const edit = curatedEditsFor(ctx.run.template, taskKey).find((e) => e.id === curatedId);
    if (!edit) return fail("unknown_curated_edit");
    if (ctx.editsInRun > 0) return fail("curated_edit_used");
    const current = findingSchema.safeParse(ctx.history.at(-1)?.payload);
    if (!current.success) return fail("invalid_task");
    payload = edit.apply(current.data);
    // Checked again under the run lock: two edits sent at once both pass the check above.
    maxHumanEdits = 1;
  } else {
    if (payloadJson === undefined) return fail("invalid_input");
    try {
      payload = JSON.parse(payloadJson);
    } catch {
      return fail("invalid_payload", "The payload is not valid JSON.");
    }
  }

  try {
    const result = await editCheckpoint(db, {
      runId,
      taskKey,
      baseVersion,
      payload,
      author: "owner",
      ...(maxHumanEdits === undefined ? {} : { maxHumanEdits }),
    });
    revalidatePath(`/runs/${runId}`, "layout");
    return { ok: true, version: result.version, invalidated: result.invalidated };
  } catch (error) {
    if (error instanceof RunRejection)
      return fail(error.code, `${MESSAGES[error.code]} ${error.message}`);
    throw error;
  }
}
