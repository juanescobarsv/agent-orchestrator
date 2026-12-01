import { getRunSnapshot } from "@orchestrator/engine";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { DagView } from "@/components/run/dag-view";
import { scenarioLabel } from "@/components/run/scenarios";
import { TaskList } from "@/components/run/task-list";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { RunStatusPill, Tag } from "@/components/ui/status-pill";
import { getDb } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) notFound();
  const snapshot = await getRunSnapshot(getDb(), parsed.data);
  if (!snapshot) notFound();
  const { run } = snapshot;
  const label = scenarioLabel(run.scenarioId);
  return (
    <PageBody>
      <PageHeader
        title={run.template}
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{run.id}</span>
            <RunStatusPill status={run.status} />
            {label ? <span>{label}</span> : null}
            {run.planSource === "fallback" ? <Tag>fallback plan</Tag> : null}
            <Link href={`/runs/${run.id}/telemetry`} className="text-accent underline">
              Telemetry
            </Link>
          </span>
        }
      />
      <Panel
        title="Task graph"
        meta={
          <span className="font-mono">
            {run.tokensUsed.toLocaleString("en-US")} / {run.tokenBudget.toLocaleString("en-US")} tokens
          </span>
        }
      >
        <DagView snapshot={snapshot} />
      </Panel>
      <Panel title="Tasks" flush>
        <TaskList snapshot={snapshot} />
      </Panel>
    </PageBody>
  );
}
