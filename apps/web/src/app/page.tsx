import { listRuns } from "@orchestrator/engine";
import { getEnv } from "@orchestrator/shared";
import { scenarioOptions } from "@/components/run/scenarios";
import { ResetDemo } from "@/components/run/reset-demo";
import { StartRun } from "@/components/run/start-run";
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
      <Panel title="Start a run">
        <StartRun scenarios={scenarioOptions(getEnv().AI_PROVIDER)} />
      </Panel>
      {getEnv().ENGINE_DRIVER === "worker" ? <ResetDemo /> : null}
      <Panel title="Recent runs" flush>
        <RunList runs={runs} now={new Date()} />
      </Panel>
    </PageBody>
  );
}
