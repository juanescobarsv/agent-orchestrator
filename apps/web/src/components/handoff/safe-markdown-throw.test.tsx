import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@orchestrator/ai", () => ({
  sanitizeMarkdown: () => {
    throw new Error("sanitizeMarkdown did not converge");
  },
}));

import { SafeMarkdown } from "./safe-markdown";

afterEach(cleanup);

it("falls back to escaped plain text when sanitizing throws", () => {
  const { container } = render(<SafeMarkdown text={"visible <script>x</script> text"} />);
  expect(container.querySelector("script")).toBeNull();
  expect(container.textContent).toContain("visible <script>x</script> text");
});
