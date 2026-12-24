import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReplayPicker } from "./replay-picker";

afterEach(cleanup);

describe("ReplayPicker", () => {
  it("is a plain GET form to the replay route with one option per recorded scenario", () => {
    const { container } = render(
      <ReplayPicker
        scenarios={[
          { id: "market-demo", label: "Market demo" },
          { id: "vendor-demo", label: "Vendor demo" },
        ]}
      />,
    );
    const form = container.querySelector("form");
    expect(form?.getAttribute("action")).toBe("/api/replay");
    expect(form?.getAttribute("method")).toBe("get");
    expect(screen.getAllByRole("option").map((o) => (o as HTMLOptionElement).value)).toEqual([
      "market-demo",
      "vendor-demo",
    ]);
    expect(screen.getByText(/replays recorded examples/)).toBeTruthy();
    expect(screen.queryByText(/start run/i)).toBeNull();
  });
});
