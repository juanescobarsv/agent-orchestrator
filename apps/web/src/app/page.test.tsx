import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Home from "./page";

describe("Home", () => {
  it("renders the title and run states", () => {
    render(<Home />);
    expect(screen.getByRole("heading", { name: "Agent Orchestrator" })).toBeInTheDocument();
    expect(screen.getByText(/budget_stopped/)).toBeInTheDocument();
  });
});
