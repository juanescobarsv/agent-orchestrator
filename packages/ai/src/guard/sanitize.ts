const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const ALT = String.raw`(?:\\.|\[[^\]]*\]|[^\[\]\\])*`;
const NAMED: Record<string, string> = { colon: ":", sol: "/", bsol: "\\", Tab: "", NewLine: "" };

const normalize = (url: string): string =>
  url
    .trim()
    .replace(/^<|>$/g, "")
    .replace(/&#x([0-9a-f]+);?/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&(\w+);/g, (m, n: string) => NAMED[n] ?? m)
    .replace(/\\(.)/g, "$1")
    .replace(/\s/g, "");

const isRelative = (url: string) => {
  const u = normalize(url);
  return !SCHEME.test(u) && !u.startsWith("//");
};
const isWebLink = (url: string) => isRelative(url) || /^https?:/i.test(normalize(url));
const firstToken = (dest: string) => /^\s*(<[^>]*>|\S*)/.exec(dest)?.[1] ?? "";

const INLINE_IMAGE = new RegExp(String.raw`!\[${ALT}\]\s*\(([^)]*)\)`, "g");

function pass(md: string): string {
  return md
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?[A-Za-z!][^>]*>?/g, "")
    .replace(INLINE_IMAGE, (m, dest: string) => (isRelative(firstToken(dest)) ? m : ""))
    .replace(/^ {0,3}\[[^\]]+\]:[ \t]*(\S*).*$/gm, (m, url: string) => (isRelative(url) ? m : ""))
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, (m, text: string, dest: string) =>
      isWebLink(firstToken(dest)) ? m : text,
    )
    .replace(/!+(?=\[)/g, "");
}

export function sanitizeMarkdown(markdown: string): string {
  let current = markdown;
  for (let i = 0; i < 20; i++) {
    const next = pass(current);
    if (next === current) break;
    current = next;
    if (i === 19) throw new Error("sanitizeMarkdown did not converge");
  }
  return current;
}
