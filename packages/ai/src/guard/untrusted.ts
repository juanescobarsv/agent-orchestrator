const SAFE_TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;
const SAFE_NONCE = /^[A-Za-z0-9_-]{8,64}$/;
const INVISIBLE = new RegExp(
  "[\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2064\\u2066-\\u2069\\uFEFF\\u00AD]",
  "g",
);
// eslint-disable-next-line no-misleading-character-class
const HIDDEN = new RegExp("[\\u{E0000}-\\u{E007F}\\u{E0100}-\\u{E01EF}\\uFE00-\\uFE0F]", "gu");
// eslint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;

export function neutralize(text: string, nonce: string): string {
  return text
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(HIDDEN, "")
    .replace(CONTROLS, "")
    .replace(/\r\n?/g, "\n")
    .split(nonce)
    .join("[nonce]")
    .replace(/<{2,}/g, (m) => "\u2039".repeat(m.length))
    .replace(/>{2,}/g, (m) => "\u203A".repeat(m.length));
}

export function newNonce(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 24);
}

export function wrapUntrusted(kind: string, id: string, text: string, nonce: string): string {
  if (!SAFE_TOKEN.test(kind)) throw new Error("wrapUntrusted: kind must be a plain token");
  if (!SAFE_TOKEN.test(id)) throw new Error("wrapUntrusted: id must be a plain token");
  if (!SAFE_NONCE.test(nonce)) throw new Error("wrapUntrusted: nonce must be 8-64 URL-safe chars");
  return `<<<UNTRUSTED kind=${kind} id=${id} nonce=${nonce}>>>\n${neutralize(text, nonce)}\n<<<END UNTRUSTED nonce=${nonce}>>>`;
}
