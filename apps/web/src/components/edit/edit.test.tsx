import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/_actions/edit", () => ({ editCheckpointAction: vi.fn() }));

import { editCheckpointAction } from "@/app/_actions/edit";
import { diffPayloads } from "./diff";
import { EditDiff } from "./edit-diff";
import { FindingEditor, type EditorProps } from "./finding-editor";

afterEach(cleanup);

const cite = { documentId: "d1", passageId: "p1", quote: "q" };
const finding = {
  claims: [{ id: "c1", text: "One", citations: [cite], provenance: "agent" }],
  dropped: [],
};
const base: EditorProps = {
  runId: "11111111-1111-4111-8111-111111111111",
  taskKey: "research-1",
  role: "researcher",
  taskStatus: "succeeded",
  hasCheckpoint: true,
  runStatus: "paused",
  provider: "fake",
  payload: finding,
  version: 1,
  curated: [],
  editsInRun: 0,
};
const open = () => fireEvent.click(screen.getByRole("button", { name: "Edit checkpoint" }));

describe("FindingEditor entry", () => {
  it("is enabled only for a paused run with an editable checkpoint", () => {
    render(<FindingEditor {...base} />);
    expect(screen.getByRole("button", { name: "Edit checkpoint" })).toBeEnabled();
  });

  it.each([
    ["running run", { runStatus: "running" }, "Pause the run"],
    ["critic role", { role: "critic" as const }, "Only Finding and Analysis"],
    ["task without checkpoint", { hasCheckpoint: false }, "no checkpoint"],
    ["task not succeeded", { taskStatus: "stale" }, "no checkpoint"],
  ])("is disabled with a reason for a %s", (_n, over, text) => {
    render(<FindingEditor {...base} {...over} />);
    expect(screen.getByRole("button", { name: "Edit checkpoint" })).toBeDisabled();
    expect(screen.getByText(new RegExp(text))).toBeVisible();
  });
});

describe("FindingEditor JSON mode", () => {
  it("lists Zod issues by path and blocks submit until valid", () => {
    render(<FindingEditor {...base} />);
    open();
    const box = screen.getByLabelText("Payload (JSON)");
    expect(screen.getByRole("button", { name: "Save edit" })).toBeEnabled();
    fireEvent.change(box, {
      target: { value: JSON.stringify({ claims: [{ id: "c1" }], dropped: [] }) },
    });
    const list = screen.getByRole("list", { name: "Validation issues" });
    expect(list.textContent).toContain("claims.0.text");
    expect(screen.getByRole("button", { name: "Save edit" })).toBeDisabled();
    fireEvent.change(box, { target: { value: "{bad" } });
    expect(screen.getByRole("list", { name: "Validation issues" })).toHaveTextContent(
      "Not valid JSON.",
    );
    expect(screen.getByRole("button", { name: "Save edit" })).toBeDisabled();
  });
});

describe("FindingEditor version", () => {
  it("sends the version its text came from, even after the page data moved on", async () => {
    const action = vi.mocked(editCheckpointAction);
    action.mockResolvedValue({ ok: true, version: 2, invalidated: [] });
    const { rerender } = render(<FindingEditor {...base} />);
    open();
    rerender(<FindingEditor {...base} version={5} />);
    // The button reads "Saving" until the transition ends.
    const save = async () =>
      fireEvent.click(await screen.findByRole("button", { name: "Save edit" }));
    await save();
    await screen.findByText(/Saved v2/);
    expect(action).toHaveBeenLastCalledWith(expect.objectContaining({ baseVersion: 1 }));
    await save();
    await waitFor(() =>
      expect(action).toHaveBeenLastCalledWith(expect.objectContaining({ baseVersion: 2 })),
    );
  });
});

describe("FindingEditor replay mode", () => {
  const replay = { ...base, provider: "replay" };
  it("offers curated edits, disables free text and says why", () => {
    render(
      <FindingEditor
        {...replay}
        curated={[
          { id: "a", label: "Edit A" },
          { id: "b", label: "Edit B" },
        ]}
      />,
    );
    open();
    expect(screen.getAllByRole("option")).toHaveLength(2);
    expect(screen.getByLabelText("Free text")).toBeDisabled();
    expect(screen.getByText("free-text edits need claude-cli")).toBeVisible();
    expect(screen.getByRole("button", { name: "Save edit" })).toBeEnabled();
  });

  it("disables the picker after one curated edit in the run, with the reason", () => {
    render(<FindingEditor {...replay} curated={[{ id: "a", label: "Edit A" }]} editsInRun={1} />);
    open();
    expect(screen.getByLabelText("Curated edit")).toBeDisabled();
    expect(screen.getByText("This run already used its one curated edit.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Save edit" })).toBeDisabled();
  });

  it("has an empty disabled picker when the task has no curated edits", () => {
    render(<FindingEditor {...replay} />);
    open();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText("No curated edits for this task.")).toBeVisible();
  });
});

describe("diffPayloads", () => {
  it("reports only changed leaves and marks added or removed ones", () => {
    const next = {
      claims: [
        { ...finding.claims[0], text: "Two" },
        { id: "c2", text: "New" },
      ],
      dropped: [],
    };
    const changes = diffPayloads(finding, next);
    const paths = changes.map((c) => c.path);
    expect(paths).toContain("claims.0.text");
    expect(paths).toContain("claims.1");
    expect(paths.some((p) => p.startsWith("dropped"))).toBe(false);
    expect(paths).not.toContain("claims.0.id");
    expect(changes.find((c) => c.path === "claims.1")?.before).toBeNull();
    expect(diffPayloads(finding, finding)).toEqual([]);
  });
});

describe("EditDiff", () => {
  const history = [
    { version: 1, kind: "agent_output", author: "researcher", payload: finding, at: null },
    {
      version: 2,
      kind: "human_edit",
      author: "owner",
      payload: { ...finding, claims: [{ ...finding.claims[0], text: "Two" }] },
      at: new Date("2026-01-02T03:04:05Z"),
    },
  ];
  it("shows original and edited values with author and time, and omits unchanged fields", () => {
    render(<EditDiff history={history} />);
    const region = screen.getByRole("region", { name: "Edit v2" });
    expect(region).toHaveTextContent("by owner");
    expect(region).toHaveTextContent("2026-01-02T03:04:05.000Z");
    expect(region).toHaveTextContent("claims.0.text");
    expect(region).toHaveTextContent('"One"');
    expect(region).toHaveTextContent('"Two"');
    expect(region).not.toHaveTextContent("claims.0.id");
  });

  it("says so when there are no edits", () => {
    render(<EditDiff history={history.slice(0, 1)} />);
    expect(screen.getByText("No edits yet.")).toBeVisible();
  });
});
