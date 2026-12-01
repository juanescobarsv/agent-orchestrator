import { getTelemetry } from "@orchestrator/engine";
import { notFound } from "next/navigation";
import { z } from "zod";
import { TelemetryView } from "@/components/telemetry/telemetry-view";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/server/db";

export const dynamic = "force-dynamic";

export default async function TelemetryPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) notFound();
  const telemetry = await getTelemetry(getDb(), parsed.data);
  if (!telemetry) notFound();
  return (
    <PageBody>
      <PageHeader title="Telemetry" meta={<span className="font-mono">{telemetry.runId}</span>} />
      <TelemetryView telemetry={telemetry} />
    </PageBody>
  );
}
