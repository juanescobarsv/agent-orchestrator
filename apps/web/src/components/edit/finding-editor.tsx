"use client";

import { handoffSchemaFor, type Role } from "@orchestrator/shared";
import { useId, useState, useTransition } from "react";
import { editCheckpointAction, type EditState } from "@/app/_actions/edit";
import { MAX_PAYLOAD_CHARS } from "./limits";
import { validatePayload } from "./validate";

export type EditorProps = {
  runId: string;
  taskKey: string;
  role: Role;
  taskStatus: string;
  hasCheckpoint: boolean;
  runStatus: string;
  provider: string;
  payload: unknown;
  version: number;
  curated: { id: string; label: string }[];
  editsInRun: number;
};

export function entryBlockReason(p: EditorProps): string | null {
  if (p.role !== "researcher" && p.role !== "analyst") {
    return "Only Finding and Analysis checkpoints can be edited.";
  }
  if (p.taskStatus !== "succeeded" || !p.hasCheckpoint)
    return "This task has no checkpoint to edit.";
  if (p.runStatus !== "paused") return "Pause the run to edit a checkpoint.";
  return null;
}

export function FindingEditor(props: EditorProps) {
  const reason = entryBlockReason(props);
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={reason !== null}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="rounded-control border border-line px-3 py-1 text-sm disabled:text-fg-2"
        >
          Edit checkpoint
        </button>
        {reason ? <span className="text-sm text-fg-2">{reason}</span> : null}
      </div>
      {open && !reason ? <EditForm {...props} /> : null}
    </div>
  );
}

function EditForm(props: EditorProps) {
  const replay = props.provider === "replay";
  const [text, setText] = useState(() => JSON.stringify(props.payload, null, 2));
  // Kept with the text, so a refresh of the page data cannot pair old text with a newer version.
  const [baseVersion, setBaseVersion] = useState(props.version);
  const [curatedId, setCuratedId] = useState(props.curated[0]?.id ?? "");
  const [result, setResult] = useState<EditState | null>(null);
  const [pending, start] = useTransition();
  const textId = useId();
  const pickId = useId();

  const issues = replay
    ? []
    : validatePayload(text, (v) => handoffSchemaFor(props.role).safeParse(v));
  const pickerReason =
    props.editsInRun > 0
      ? "This run already used its one curated edit."
      : props.curated.length === 0
        ? "No curated edits for this task."
        : null;
  const canSubmit = replay
    ? pickerReason === null && curatedId !== ""
    : issues.length === 0 && text.length <= MAX_PAYLOAD_CHARS;

  const submit = () =>
    start(async () => {
      const base = { runId: props.runId, taskKey: props.taskKey, baseVersion };
      const saved = await editCheckpointAction(
        replay ? { ...base, curatedId } : { ...base, payloadJson: text },
      );
      if (saved.ok) setBaseVersion(saved.version);
      setResult(saved);
    });

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit && !pending) submit();
      }}
    >
      {replay ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={pickId} className="text-sm">
            Curated edit
          </label>
          <select
            id={pickId}
            value={curatedId}
            disabled={pickerReason !== null}
            onChange={(e) => setCuratedId(e.target.value)}
            className="rounded-control border border-line bg-surface px-2 py-1 text-sm"
          >
            {props.curated.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          {pickerReason ? <p className="text-sm text-fg-2">{pickerReason}</p> : null}
          <label htmlFor={textId} className="text-sm">
            Free text
          </label>
          <textarea
            id={textId}
            disabled
            rows={2}
            className="rounded-control border border-line p-2 text-sm"
          />
          <p className="text-sm text-fg-2">free-text edits need claude-cli</p>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <label htmlFor={textId} className="text-sm">
            Payload (JSON)
          </label>
          <textarea
            id={textId}
            value={text}
            rows={14}
            spellCheck={false}
            aria-invalid={issues.length > 0}
            onChange={(e) => setText(e.target.value)}
            className="rounded-control border border-line bg-surface p-2 font-mono text-xs"
          />
          {issues.length > 0 ? (
            <ul aria-label="Validation issues" className="list-disc pl-5 text-sm text-danger">
              {issues.map((i, n) => (
                <li key={n}>
                  <span className="font-mono">{i.path || "(root)"}</span>: {i.message}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={!canSubmit || pending}
          className="rounded-control border border-line px-3 py-1 text-sm disabled:text-fg-2"
        >
          {pending ? "Saving" : "Save edit"}
        </button>
        {result ? (
          <p role={result.ok ? "status" : "alert"} className="text-sm">
            {result.ok
              ? `Saved v${result.version}. Stale: ${result.invalidated.join(", ") || "none"}.`
              : result.message}
          </p>
        ) : null}
      </div>
    </form>
  );
}
