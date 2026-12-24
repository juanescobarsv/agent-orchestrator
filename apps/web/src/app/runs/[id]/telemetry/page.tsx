import { getRunSnapshot, getTelemetry } from "@orchestrator/engine";
import { getEnv } from "@orchestrator/shared";
import { notFound } from "next/navigation";
import { z } from "zod";
import { timingNote } from "@/components/run/timing-note";
import { TelemetryView } from "@/components/telemetry/telemetry-view";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function TelemetryPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) notFound();
  const telemetry = await getTelemetry(getDb(), parsed.data);
  const snapshot = await getRunSnapshot(getDb(), parsed.data);
  if (!telemetry || !snapshot) notFound();
  const note = timingNote(snapshot.run.provider, getEnv().AI_PROVIDER);
  return (
    <PageBody>
      <PageHeader title="Telemetry" meta={<span className="font-mono">{telemetry.runId}</span>} />
      {note ? <p className="text-xs text-fg-2">{note}</p> : null}
      <TelemetryView telemetry={telemetry} />
    </PageBody>
  );
}
