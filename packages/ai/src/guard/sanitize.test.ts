import { micromark } from "micromark";
import { describe, expect, it } from "vitest";
import { sanitizeMarkdown } from ".";

const host = ["collect", "invalid"].join(".");
const url = `https://${host}/p.png`;
const FORBIDDEN = new RegExp(`${host}|javascript:|<img|<script`, "i");

const probes: Record<string, string> = {
  reference: `![s][r]\n\n[r]: ${url}`,
  collapsed: `![s][]\n\n[s]: ${url}`,
  shortcut: `![s]\n\n[s]: ${url}`,
  bracketAlt: `![a[b]c](${url})`,
  escapedBracketAlt: `![a\\]b](${url})`,
  entityScheme: `![s](https&colon;//${host}/p.png)`,
  escapedScheme: `![s](https\\://${host}/p.png)`,
  backslashSlashes: `![s](/\\/${host}/p.png)`,
  htmlReassembly: `<<b>img src="${url}">`,
  scriptReassembly: "<<b>script>alert(1)",
  jsDefinition: "[r]: javascript:alert(1)\n\n[x][r]",
  remoteDefinition: `[r]: ${url}`,
};

describe("sanitizeMarkdown probes", () => {
  for (const [name, md] of Object.entries(probes)) {
    it(`removes ${name}`, () => {
      expect(sanitizeMarkdown(md)).not.toMatch(FORBIDDEN);
    });
  }

  it("leaves no image or link syntax when a removal exposes a new one", () => {
    const out = sanitizeMarkdown(`![s][](javascript:1)(${url})`);
    expect(out).not.toMatch(/!\[|javascript:/);
    expect(micromark(out)).not.toMatch(/<img/i);
  });

  it("keeps a relative link", () => {
    const md = "[doc](/docs/a)";
    expect(sanitizeMarkdown(md)).toBe(md);
  });
});

const renderedProbes: Record<string, string> = {
  nestedImage: `![a![b](${url})](${url})`,
  definitionOnNextLine: `![s]\n\n[s]:\n${url}`,
  definitionInBlockquote: `![s]\n\n> [s]: ${url}`,
  escapedBracketLabel: `![s\\]]\n\n[s\\]]: ${url}`,
  escapedBracketReference: `![s\\]][s\\]]\n\n[s\\]]: ${url}`,
};

describe("sanitizeMarkdown rendered output", () => {
  for (const [name, md] of Object.entries({ ...probes, ...renderedProbes })) {
    it(`renders no remote image for ${name}`, () => {
      const html = micromark(sanitizeMarkdown(md));
      expect(html).not.toMatch(/<img[^>]*src="(?!\/(?!\/))/i);
    });
  }

  it("renders a relative image as text, never an img", () => {
    expect(micromark(sanitizeMarkdown("![chart](/img/a.png)"))).not.toMatch(/<img/i);
  });

  const bangs = "!".repeat(21);
  const longBangProbes: Record<string, string> = {
    blockquoteDefinition: `${bangs}[s]\n\n> [s]: ${url}`,
    nextLineDefinition: `${bangs}[s] (x)\n\n[s]:\n${url}`,
  };
  for (const [name, md] of Object.entries(longBangProbes)) {
    it(`renders no image behind a 21-bang run for ${name}`, () => {
      const out = sanitizeMarkdown(md);
      expect(out).not.toMatch(/!\[/);
      expect(micromark(out)).not.toMatch(/<img/i);
    });
  }

  it("throws when sanitizing does not reach a fixpoint", () => {
    const deep = "[".repeat(25) + "a" + "](javascript:0)".repeat(25);
    expect(() => sanitizeMarkdown(deep)).toThrow(/converge/i);
  });
});

describe("sanitizeMarkdown on pathological input", () => {
  it(
    "handles unbalanced bracket runs without exponential backtracking",
    { timeout: 15_000 },
    () => {
      const text = "![[" + "[[a]".repeat(40) + "x";
      // CPU time of this process, so a busy machine does not count against it.
      const start = process.cpuUsage();
      sanitizeMarkdown(text);
      expect(process.cpuUsage(start).user / 1_000).toBeLessThan(1_500);
    },
  );

  it("still strips an image whose alt text has brackets", () => {
    expect(sanitizeMarkdown(`![a [b] c](${url})`)).not.toContain(host);
  });
});
