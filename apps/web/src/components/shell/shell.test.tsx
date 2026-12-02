import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Badges } from "./badges";
import { isActive, Nav } from "./nav";
import { applyThemePref, parseThemePref, THEME_INIT_SCRIPT, THEME_STORAGE_KEY } from "./theme";
import { ThemeToggle } from "./theme-toggle";

vi.mock("next/navigation", () => ({ usePathname: () => "/" }));

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
  localStorage.clear();
});

describe("theme preference", () => {
  it("parses only known values", () => {
    expect(parseThemePref("dark")).toBe("dark");
    expect(parseThemePref("light")).toBe("light");
    expect(parseThemePref("blue")).toBe("system");
  });

  it("pins data-theme, remembers it, and the init script restores it", () => {
    applyThemePref("light");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    delete document.documentElement.dataset.theme;
    new Function(THEME_INIT_SCRIPT)();
    expect(document.documentElement.dataset.theme).toBe("light");
    applyThemePref("system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it("ignores a stored value that is not a theme", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "<img>");
    new Function(THEME_INIT_SCRIPT)();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});

describe("ThemeToggle", () => {
  it("is a group of pressed-state buttons that sets data-theme", () => {
    render(<ThemeToggle />);
    expect(screen.getByRole("group", { name: "Color theme" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Auto/ })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /Dark/ }));
    expect(screen.getByRole("button", { name: /Dark/ })).toHaveAttribute("aria-pressed", "true");
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});

describe("Nav and Badges", () => {
  it("renders one Main navigation with the current page marked", () => {
    render(<Nav />);
    expect(screen.getAllByRole("navigation", { name: "Main" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Runs" })).toHaveAttribute("aria-current", "page");
    expect(isActive("/", "/runs/abc")).toBe(true);
    expect(isActive("/", null)).toBe(false);
  });

  it("sizes the sidebar at 208 px and collapses it below md", () => {
    const { container } = render(<Nav />);
    const header = container.querySelector("header")!;
    expect(header.className).toContain("md:w-[208px]");
    expect(header.className).not.toContain(" flex-col ");
  });

  it("shows the synthetic data and provider badges", () => {
    render(<Badges provider="replay" />);
    expect(screen.getByText("Synthetic data")).toBeInTheDocument();
    expect(screen.getByText("AI: replay")).toBeInTheDocument();
    expect(screen.queryByText(/^Recorded /)).not.toBeInTheDocument();
  });

  it("names the recording date when one is given", () => {
    render(<Badges provider="replay" recordedOn="2026-12-01" />);
    expect(screen.getByText("Recorded 2026-12-01")).toBeInTheDocument();
  });
});

describe("demo banner", () => {
  it("states the mode in the exact words", async () => {
    const { DemoBanner } = await import("./demo-banner");
    render(<DemoBanner />);
    expect(screen.getByRole("status").textContent).toBe("Public demo: read-only, recorded data");
  });
});
