import { getLiveRun } from "@orchestrator/engine";
import { getEnv } from "@orchestrator/shared";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { LiveRun } from "@/components/run/live-run";
import { scenarioLabel } from "@/components/run/scenarios";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Tag } from "@/components/ui/status-pill";
import { getDb } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) notFound();
  const live = await getLiveRun(getDb(), parsed.data, 0);
  if (!live?.snapshot) notFound();
  const { run } = live.snapshot;
  const label = scenarioLabel(run.scenarioId);
  const demo = getEnv().PUBLIC_DEMO;
  return (
    <PageBody>
      <PageHeader
        title={run.template}
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{run.id}</span>
            {label ? <span>{label}</span> : null}
            {run.planSource === "fallback" ? <Tag>fallback plan</Tag> : null}
            <Link href={`/runs/${run.id}/report`} className="text-accent underline">
              Report
            </Link>
            <Link href={`/runs/${run.id}/telemetry`} className="text-accent underline">
              Telemetry
            </Link>
          </span>
        }
      />
      <LiveRun
        runId={run.id}
        snapshot={live.snapshot}
        events={live.events}
        drive={!demo && getEnv().ENGINE_DRIVER === "request"}
        readOnly={demo}
      />
    </PageBody>
  );
}
