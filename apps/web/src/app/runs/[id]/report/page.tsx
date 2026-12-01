import { TEMPLATE_REGISTRY } from "@orchestrator/ai";
import { getCitedPassages, getReportView } from "@orchestrator/engine";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { citationsOf } from "@/components/handoff/citations";
import { HandoffView } from "@/components/handoff/handoff-view";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { RunStatusPill } from "@/components/ui/status-pill";
import { getDb } from "@/server/db";

export const dynamic = "force-dynamic";

const FALLBACK_NOTICE = "Synthetic data. Every name, figure and quote is invented for this demo.";

function templateNotice(template: string): string {
  const entry = (TEMPLATE_REGISTRY as Record<string, (typeof TEMPLATE_REGISTRY)[keyof typeof TEMPLATE_REGISTRY]>)[template];
  return entry?.spec().notice ?? FALLBACK_NOTICE;
}

export default async function ReportPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) notFound();
  const db = getDb();
  const view = await getReportView(db, parsed.data);
  if (!view) notFound();
  const { run, report, partial } = view;
  const notice = templateNotice(run.template);
  const passages = report ? await getCitedPassages(db, run.id, citationsOf("synthesizer", report.payload)) : {};
  return (
    <PageBody>
      <PageHeader
        title="Report"
        meta={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono">{run.id}</span>
            <RunStatusPill status={run.status} />
            <Link href={`/runs/${run.id}`} className="text-accent underline">
              Run
            </Link>
          </span>
        }
      />
      <p role="note" className="rounded-panel border border-line bg-surface px-3 py-2 text-sm text-fg-2">
        {notice}
      </p>
      {report ? (
        <Panel title="Findings" meta={<span className="font-mono">{report.taskKey}</span>}>
          <HandoffView runId={run.id} role="synthesizer" payload={report.payload} passages={passages} />
        </Panel>
      ) : (
        <Panel title="Partial results">
          <p className="text-sm">
            This run has no report. Status <span className="font-mono">{run.status}</span>
            {partial.errorCode ? (
              <>
                , last error <span className="font-mono">{partial.errorCode}</span>
              </>
            ) : null}
            .
          </p>
          {partial.kept.length ? (
            <ul aria-label="Kept checkpoints" className="mt-2 flex flex-col gap-1 text-sm">
              {partial.kept.map((k) => (
                <li key={k.taskKey}>
                  <Link
                    href={`/runs/${run.id}/tasks/${encodeURIComponent(k.taskKey)}`}
                    className="font-mono text-accent underline"
                  >
                    {k.taskKey}
                  </Link>{" "}
                  <span className="font-mono text-xs text-fg-2">v{k.version}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-fg-2">No checkpoints were kept.</p>
          )}
        </Panel>
      )}
    </PageBody>
  );
}
