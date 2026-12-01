import { sanitizeMarkdown } from "@orchestrator/ai";
import ReactMarkdown from "react-markdown";

export const MAX_MARKDOWN_CHARS = 20_000;

function trySanitize(text: string): string | null {
  try {
    return sanitizeMarkdown(text);
  } catch {
    return null;
  }
}

export function SafeMarkdown({ text }: { text: string }) {
  const truncated = text.length > MAX_MARKDOWN_CHARS;
  const capped = truncated ? text.slice(0, MAX_MARKDOWN_CHARS) : text;
  const clean = trySanitize(capped);
  return (
    <div className="flex flex-col gap-2 text-sm text-fg">
      {clean === null ? (
        <p className="whitespace-pre-wrap">{capped}</p>
      ) : (
        <ReactMarkdown
          skipHtml
          components={{
            img: () => null,
            a: ({ href, children }) => (
              <a href={href} rel="noopener noreferrer nofollow" className="text-accent underline">
                {children}
              </a>
            ),
          }}
        >
          {clean}
        </ReactMarkdown>
      )}
      {truncated ? <p className="text-xs text-fg-2">Text truncated for display.</p> : null}
    </div>
  );
}
