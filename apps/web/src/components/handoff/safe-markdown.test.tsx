import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { SafeMarkdown } from "./safe-markdown";

afterEach(cleanup);

it("shows a link from model text as plain text with its host, never as a link", () => {
  const { container } = render(
    <SafeMarkdown
      text={"**Read** [the source](https://site.example/login) and [this](/runs/1)."}
    />,
  );
  expect(container.querySelector("strong")?.textContent).toBe("Read");
  expect(container.querySelector("a")).toBeNull();
  expect(container.textContent).toBe("Read the source (site.example) and this.");
});
