"use client";

import type { CitedPassage } from "@orchestrator/engine";
import type { Citation } from "@orchestrator/shared";
import { useEffect, useRef, useState } from "react";
import { passageKey } from "./citations";

function Highlighted({ body, quote }: { body: string; quote: string }) {
  const at = body.indexOf(quote);
  if (at < 0) {
    return (
      <p className="text-sm">
        <mark className="bg-raised text-fg">{quote}</mark>
        <span className="block text-xs text-fg-2">Quote not found in the passage text.</span>
      </p>
    );
  }
  return (
    <p className="text-sm whitespace-pre-wrap">
      {body.slice(0, at)}
      <mark className="bg-raised text-fg">{quote}</mark>
      {body.slice(at + quote.length)}
    </p>
  );
}

export function CitationChips({
  citations,
  passages,
}: {
  citations: Citation[];
  passages: Record<string, CitedPassage>;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const chips = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    if (open !== null) panel.current?.focus();
  }, [open]);
  const close = () => {
    const index = open;
    setOpen(null);
    if (index !== null) chips.current[index]?.focus();
  };
  const active = open === null ? null : citations[open];
  const passage = active ? passages[passageKey(active)] : undefined;
  return (
    <div
      onKeyDown={(e) => {
        if (e.key === "Escape" && open !== null) {
          e.stopPropagation();
          close();
        }
      }}
    >
      <ul aria-label="Citations" className="flex flex-wrap gap-1.5">
        {citations.map((c, i) => (
          <li key={`${passageKey(c)}-${i}`}>
            <button
              type="button"
              ref={(el) => {
                chips.current[i] = el;
              }}
              aria-expanded={open === i}
              onClick={() => setOpen(open === i ? null : i)}
              className="min-h-11 rounded-tag border border-line-strong px-1.5 font-mono text-2xs text-fg-2 hover:bg-raised md:min-h-6"
            >
              {passageKey(c)}
            </button>
          </li>
        ))}
      </ul>
      {active ? (
        <div
          ref={panel}
          role="dialog"
          tabIndex={-1}
          aria-label={`Passage ${active.passageId}`}
          className="mt-2 flex flex-col gap-1 rounded-panel border border-line-strong bg-surface p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium">
              {passage?.title ?? "Document not found in this run's corpus"}
            </p>
            <button
              type="button"
              onClick={close}
              className="min-h-11 px-2 text-xs underline md:min-h-6"
            >
              Close
            </button>
          </div>
          <p className="font-mono text-2xs text-fg-2">
            {active.documentId} / {active.passageId}
          </p>
          <Highlighted body={passage?.body ?? ""} quote={active.quote} />
        </div>
      ) : null}
    </div>
  );
}
