import { listRuns } from "@orchestrator/engine";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { getDb } from "@/server/db";
import { RunList } from "./run-list";

export const dynamic = "force-dynamic";

export default async function Home() {
  const runs = await listRuns(getDb());
  return (
    <PageBody>
      <PageHeader title="Runs" meta={`${runs.length} shown`} />
      <Panel title="Recent runs" flush>
        <RunList runs={runs} now={new Date()} />
      </Panel>
    </PageBody>
  );
}
