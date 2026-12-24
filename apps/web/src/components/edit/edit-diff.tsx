import type { EditContext } from "@orchestrator/engine";
import { Panel } from "@/components/ui/panel";
import { diffPayloads } from "./diff";

export function EditDiff({ history }: { history: EditContext["history"] }) {
  const edits = history
    .map((entry, i) => ({ entry, previous: history[i - 1] }))
    .filter((x) => x.entry.kind === "human_edit" && x.previous)
    .reverse();
  return (
    <Panel title="Edits" flush>
      {edits.length === 0 ? (
        <p className="px-3 py-2 text-sm text-fg-2">No edits yet.</p>
      ) : (
        <div className="divide-y divide-line">
          {edits.map(({ entry, previous }) => {
            const changes = diffPayloads(previous?.payload, entry.payload);
            return (
              <section
                key={entry.version}
                aria-label={`Edit v${entry.version}`}
                className="px-3 py-2"
              >
                <p className="mb-2 flex flex-wrap gap-x-3 text-xs text-fg-2">
                  <span className="font-mono">
                    v{previous?.version} to v{entry.version}
                  </span>
                  <span>by {entry.author}</span>
                  {entry.at ? (
                    <time dateTime={entry.at.toISOString()}>{entry.at.toISOString()}</time>
                  ) : null}
                </p>
                <table className="w-full table-fixed text-sm">
                  <thead className="text-left text-xs text-fg-2">
                    <tr>
                      <th className="w-1/4 pr-2 font-normal">Field</th>
                      <th className="w-[37%] pr-2 font-normal">Original</th>
                      <th className="font-normal">Edited</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changes.map((c) => (
                      <tr key={c.path} className="align-top">
                        <td className="break-words pr-2 font-mono text-xs">{c.path}</td>
                        <td className="break-words pr-2 font-mono text-xs">
                          {c.before ?? "(absent)"}
                        </td>
                        <td className="break-words font-mono text-xs">{c.after ?? "(absent)"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
