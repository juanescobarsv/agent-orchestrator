import { getEnv } from "@orchestrator/shared";
import { curatedEditsFor } from "@orchestrator/ai";
import { getCitedPassages, getEditContext, getTaskDetail } from "@orchestrator/engine";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { EditDiff } from "@/components/edit/edit-diff";
import { FindingEditor } from "@/components/edit/finding-editor";
import { citationsOf } from "@/components/handoff/citations";
import { HandoffView } from "@/components/handoff/handoff-view";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/states";
import { AttemptStatusPill, Tag, TaskStatusPill } from "@/components/ui/status-pill";
import { getDb } from "@/server/db";

export const dynamic = "force-dynamic";

const paramsSchema = z.object({
  id: z.uuid(),
  key: z
    .string()
    .min(1)
    .max(100)
    .transform((k) => {
      try {
        return decodeURIComponent(k);
      } catch {
        return k;
      }
    }),
});

export default async function TaskPage({
  params,
}: {
  params: Promise<{ id: string; key: string }>;
}) {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  const { id, key } = parsed.data;
  const db = getDb();
  const detail = await getTaskDetail(db, id, key);
  const edit = await getEditContext(db, id, key);
  if (!detail || !edit) notFound();
  const { task, attempts, current, versions } = detail;
  const passages = current
    ? await getCitedPassages(db, id, citationsOf(task.role, current.payload))
    : {};
  return (
    <PageBody>
      <PageHeader
        title={task.key}
        mono
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <span>{task.role}</span>
            <TaskStatusPill status={task.status} />
            <Link href={`/runs/${id}`} className="text-accent underline">
              Run
            </Link>
          </span>
        }
      />
      <Panel
        title="Current checkpoint"
        meta={current ? <span className="font-mono">v{current.version}</span> : null}
      >
        {current ? (
          <HandoffView
            runId={id}
            role={task.role}
            payload={current.payload}
            passages={passages}
            verdicts={detail.verdicts}
          />
        ) : (
          <EmptyState title="No checkpoint yet">This task has not produced output.</EmptyState>
        )}
      </Panel>
      <Panel title="Edit">
        {getEnv().PUBLIC_DEMO ? (
          <p className="text-sm text-fg-2">
            Editing is off in the public demo. This run is a recorded example.
          </p>
        ) : (
          <FindingEditor
            runId={id}
            taskKey={key}
            role={task.role}
            taskStatus={task.status}
            hasCheckpoint={current !== null}
            runStatus={edit.run.status}
            provider={edit.run.provider}
            payload={current?.payload ?? null}
            curated={curatedEditsFor(edit.run.template, key).map(({ id: cid, label }) => ({
              id: cid,
              label,
            }))}
            editsInRun={edit.editsInRun}
          />
        )}
      </Panel>
      <EditDiff history={edit.history} />
      <Panel title="Attempts" flush>
        {attempts.length ? (
          <ol aria-label="Attempts" className="divide-y divide-line">
            {attempts.map((a) => (
              <li
                key={a.attemptNo}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm"
              >
                <span className="font-mono">#{a.attemptNo}</span>
                <AttemptStatusPill status={a.status} />
                {a.errorCode ? <Tag>{a.errorCode}</Tag> : null}
                <span className="font-mono text-xs text-fg-2">{a.workerId}</span>
                <span className="font-mono text-xs text-fg-2">
                  {a.tokens.toLocaleString("en-US")} tokens
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="px-3 py-2 text-sm text-fg-2">No attempts yet.</p>
        )}
      </Panel>
      <Panel title="Version history" flush>
        {versions.length ? (
          <ol aria-label="Versions" className="divide-y divide-line">
            {versions.map((v) => (
              <li
                key={v.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm"
              >
                <span className="font-mono">v{v.version}</span>
                <span>{v.kind === "human_edit" ? "edited by owner" : "agent output"}</span>
                <span className="text-xs text-fg-2">{v.author}</span>
                {v.id === current?.id ? <Tag>current</Tag> : null}
              </li>
            ))}
          </ol>
        ) : (
          <p className="px-3 py-2 text-sm text-fg-2">No versions yet.</p>
        )}
      </Panel>
    </PageBody>
  );
}
