import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { citationsOf } from "./citations";
import { HandoffView } from "./handoff-view";
import { MAX_MARKDOWN_CHARS, SafeMarkdown } from "./safe-markdown";

afterEach(cleanup);

const RUN = "11111111-1111-4111-8111-111111111111";
const cite = (passageId: string, quote = "Revenue grew 12 percent") => ({
  documentId: "doc-1",
  passageId,
  quote,
});
const passages = {
  "doc-1/p-1": { title: "Quarterly update", body: "Intro. Revenue grew 12 percent in Q3. Outro." },
  "doc-1/p-2": { title: "Quarterly update", body: "Revenue fell." },
};
const claim = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  text: `Claim text ${id}`,
  citations: [cite("p-1")],
  provenance: "agent",
  ...over,
});

describe("HandoffView", () => {
  it("shows the designed error state, not raw JSON, for a payload that fails its schema", () => {
    const { container } = render(
      <HandoffView
        runId={RUN}
        role="researcher"
        payload={{ claims: "bad", secretField: "zzz" }}
        passages={{}}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("does not match its schema");
    expect(container.textContent).not.toContain("secretField");
  });

  it("opens the passage panel from a chip with the quote highlighted and closes on Escape", () => {
    render(
      <HandoffView
        runId={RUN}
        role="researcher"
        payload={{ claims: [claim("c1")], dropped: [] }}
        passages={passages}
      />,
    );
    const chip = screen.getByRole("button", { name: "doc-1/p-1" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(chip);
    const panel = screen.getByRole("dialog", { name: "Passage p-1" });
    expect(within(panel).getByText("Quarterly update")).toBeVisible();
    expect(within(panel).getByText("doc-1 / p-1")).toBeVisible();
    const mark = panel.querySelector("mark");
    expect(mark?.textContent).toBe("Revenue grew 12 percent");
    expect(panel.textContent).toContain("Intro.");
    expect(document.activeElement).toBe(panel);
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(chip);
  });

  it("says so when the quote is not in the passage", () => {
    render(
      <HandoffView
        runId={RUN}
        role="researcher"
        payload={{
          claims: [claim("c1", { citations: [cite("p-2", "invented quote")] })],
          dropped: [],
        }}
        passages={passages}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "doc-1/p-2" }));
    expect(screen.getByText("Quote not found in the passage text.")).toBeVisible();
  });

  it("keeps unsupported and contradicted claims visible, lists dropped claims and owner edits", () => {
    render(
      <HandoffView
        runId={RUN}
        role="researcher"
        payload={{
          claims: [claim("c1"), claim("c2", { provenance: "owner" }), claim("c3")],
          dropped: [{ id: "d1", text: "Dropped text", reason: "quote not in passage" }],
        }}
        verdicts={{
          verdicts: [
            { claimId: "c1", verdict: "unsupported", rationale: "no basis" },
            { claimId: "c3", verdict: "contradicted", rationale: "p-2 disagrees" },
          ],
        }}
        passages={passages}
      />,
    );
    const claims = Array.from(screen.getByRole("list", { name: "Claims" }).children);
    expect(claims).toHaveLength(3);
    expect(within(claims[0] as HTMLElement).getByText("Unsupported")).toBeVisible();
    expect(within(claims[2] as HTMLElement).getByText("Contradicted")).toBeVisible();
    expect(within(claims[2] as HTMLElement).getByText("Contradicting passages")).toBeVisible();
    expect(within(claims[1] as HTMLElement).getByText("edited by owner")).toBeVisible();
    expect(within(claims[0] as HTMLElement).queryByText("edited by owner")).toBeNull();
    const dropped = screen.getByRole("region", { name: "Dropped claims" });
    expect(dropped).toHaveTextContent("Dropped text");
    expect(dropped).toHaveTextContent("Reason: quote not in passage");
  });

  it("renders critic verdicts and analysis rows with links to the cited tasks", () => {
    render(
      <>
        <HandoffView
          runId={RUN}
          role="critic"
          payload={{ verdicts: [{ claimId: "c1", verdict: "supported", rationale: "matches" }] }}
          passages={{}}
        />
        <HandoffView
          runId={RUN}
          role="analyst"
          payload={{
            kind: "trend",
            rows: [{ text: "Row one", cites: [{ taskKey: "research-1", claimId: "c1" }] }],
          }}
          passages={{}}
        />
      </>,
    );
    expect(screen.getByText("Supported")).toBeVisible();
    expect(screen.getByRole("link", { name: "research-1/c1" })).toHaveAttribute(
      "href",
      `/runs/${RUN}/tasks/research-1`,
    );
  });

  it("renders a report with a chip on every cited section and open-question passages", () => {
    const payload = {
      title: "Market report",
      summary: "Summary text",
      sections: [
        { heading: "One", body: "Body one", citations: [cite("p-1")] },
        { heading: "Two", body: "Body two", citations: [cite("p-2", "Revenue fell")] },
      ],
      openQuestions: [
        { text: "Why the gap?", passages: [cite("p-1"), cite("p-2", "Revenue fell")] },
      ],
    };
    render(<HandoffView runId={RUN} role="synthesizer" payload={payload} passages={passages} />);
    const sections = payload.sections.map((s) => screen.getByRole("region", { name: s.heading }));
    expect(sections).toHaveLength(2);
    for (const s of sections) expect(within(s).getAllByRole("button").length).toBeGreaterThan(0);
    const open = screen.getByRole("region", { name: "Open questions" });
    expect(within(open).getAllByRole("button")).toHaveLength(2);
    expect(citationsOf("synthesizer", payload)).toHaveLength(4);
  });

  it("renders no script, img or remote image from model text while keeping the paragraph", () => {
    const text = [
      "Plain paragraph survives.",
      "<script>window.__pwned = 1</script>",
      '<img src="https://x.invalid/a.png" onerror="alert(1)">',
      "![tracker](https://x.invalid/t.png)",
    ].join("\n\n");
    const { container } = render(
      <HandoffView
        runId={RUN}
        role="researcher"
        payload={{ claims: [claim("c1", { text })], dropped: [] }}
        passages={passages}
      />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).not.toContain("x.invalid");
    expect(screen.getByText("Plain paragraph survives.")).toBeVisible();
  });
});

describe("SafeMarkdown", () => {
  it("caps very long input and says it was truncated", () => {
    const { container } = render(<SafeMarkdown text={"a".repeat(MAX_MARKDOWN_CHARS + 500)} />);
    expect(container.textContent).toContain("Text truncated for display.");
    expect(container.textContent?.replace("Text truncated for display.", "")).toHaveLength(
      MAX_MARKDOWN_CHARS,
    );
  });

  it("does not truncate input at the cap", () => {
    const { container } = render(<SafeMarkdown text={"a".repeat(MAX_MARKDOWN_CHARS)} />);
    expect(container.textContent).not.toContain("truncated");
  });
});
