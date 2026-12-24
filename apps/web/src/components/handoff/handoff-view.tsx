import type { CitedPassage } from "@orchestrator/engine";
import {
  criticVerdictSchema,
  handoffSchemaFor,
  type Analysis,
  type CriticVerdict,
  type Finding,
  type Plan,
  type Report,
  type Role,
} from "@orchestrator/shared";
import Link from "next/link";
import { ErrorState } from "@/components/ui/states";
import { StatusPill, Tag, type Tone } from "@/components/ui/status-pill";
import { CitationChips } from "./citation-chips";
import { SafeMarkdown } from "./safe-markdown";

type Passages = Record<string, CitedPassage>;
type Verdict = CriticVerdict["verdicts"][number]["verdict"];

const VERDICT_META: Record<Verdict, { tone: Tone; icon: string; label: string }> = {
  supported: { tone: "good", icon: "✓", label: "Supported" },
  unsupported: { tone: "warning", icon: "!", label: "Unsupported" },
  contradicted: { tone: "critical", icon: "✕", label: "Contradicted" },
};

function VerdictLine({ verdict, rationale }: { verdict: Verdict; rationale: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <StatusPill {...VERDICT_META[verdict]} boxed />
      <SafeMarkdown text={rationale} />
    </div>
  );
}

function FindingBody({
  data,
  passages,
  verdicts,
}: {
  data: Finding;
  passages: Passages;
  verdicts: CriticVerdict | null;
}) {
  const byClaim = new Map(verdicts?.verdicts.map((v) => [v.claimId, v]));
  return (
    <div className="flex flex-col gap-3">
      {data.omittedDocuments?.length ? (
        <p role="note" className="text-sm text-fg-2">
          Passage limit reached. These in-scope documents were not sent in full to this researcher:{" "}
          <span className="font-mono">{data.omittedDocuments.join(", ")}</span>
        </p>
      ) : null}
      <ul aria-label="Claims" className="flex flex-col gap-3">
        {data.claims.map((claim) => {
          const verdict = byClaim.get(claim.id);
          return (
            <li key={claim.id} className="flex flex-col gap-1.5 border-b border-line pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-2xs text-fg-2">{claim.id}</span>
                {claim.provenance === "owner" ? <Tag>edited by owner</Tag> : null}
              </div>
              <SafeMarkdown text={claim.text} />
              {verdict ? (
                <VerdictLine verdict={verdict.verdict} rationale={verdict.rationale} />
              ) : null}
              {verdict?.verdict === "contradicted" ? (
                <p className="text-xs font-medium text-fg-2">Contradicting passages</p>
              ) : null}
              <CitationChips citations={claim.citations} passages={passages} />
            </li>
          );
        })}
      </ul>
      {data.dropped.length ? (
        <section aria-label="Dropped claims" className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">Dropped claims</h3>
          <ul className="flex flex-col gap-1">
            {data.dropped.map((d) => (
              <li key={d.id} className="text-sm">
                <span className="font-mono text-2xs text-fg-2">{d.id}</span>{" "}
                <SafeMarkdown text={d.text} />
                <p className="text-xs text-fg-2">Reason: {d.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function AnalysisBody({ data, runId }: { data: Analysis; runId: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-fg-2">
        Kind <span className="font-mono">{data.kind}</span>
      </p>
      <ul aria-label="Analysis rows" className="flex flex-col gap-2">
        {data.rows.map((row, i) => (
          <li key={i} className="flex flex-col gap-1 border-b border-line pb-2">
            <SafeMarkdown text={row.text} />
            <p className="flex flex-wrap gap-x-3 text-xs text-fg-2">
              {row.cites.map((c) => (
                <Link
                  key={`${c.taskKey}/${c.claimId}`}
                  href={`/runs/${runId}/tasks/${encodeURIComponent(c.taskKey)}`}
                  className="font-mono text-accent underline"
                >
                  {c.taskKey}/{c.claimId}
                </Link>
              ))}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReportBody({ data, passages }: { data: Report; passages: Passages }) {
  return (
    <article className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h3 className="text-base font-semibold">{data.title}</h3>
        <SafeMarkdown text={data.summary} />
      </header>
      {data.sections.map((section, i) => (
        <section key={i} aria-label={section.heading} className="flex flex-col gap-1.5">
          <h3 className="text-sm font-medium">{section.heading}</h3>
          <SafeMarkdown text={section.body} />
          <CitationChips citations={section.citations} passages={passages} />
        </section>
      ))}
      {data.openQuestions.length ? (
        <section aria-label="Open questions" className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">Open questions</h3>
          <ul className="flex flex-col gap-2">
            {data.openQuestions.map((q, i) => (
              <li key={i} className="flex flex-col gap-1.5">
                <SafeMarkdown text={q.text} />
                <CitationChips citations={q.passages} passages={passages} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}

function PlanBody({ data }: { data: Plan }) {
  return (
    <ul aria-label="Planned tasks" className="flex flex-col gap-1 text-sm">
      {data.tasks.map((t) => (
        <li key={t.key}>
          <span className="font-mono text-xs">{t.key}</span>{" "}
          <span className="text-fg-2">{t.role}</span>
        </li>
      ))}
    </ul>
  );
}

export function HandoffView({
  runId,
  role,
  payload,
  passages,
  verdicts = null,
}: {
  runId: string;
  role: Role;
  payload: unknown;
  passages: Passages;
  verdicts?: unknown;
}) {
  const parsed = handoffSchemaFor(role).safeParse(payload);
  if (!parsed.success) {
    return (
      <ErrorState title="This handoff does not match its schema">
        The stored output cannot be shown. The version history lists every checkpoint.
      </ErrorState>
    );
  }
  const data = parsed.data;
  if (role === "researcher") {
    const critic = criticVerdictSchema.safeParse(verdicts);
    return (
      <FindingBody
        data={data as Finding}
        passages={passages}
        verdicts={critic.success ? critic.data : null}
      />
    );
  }
  if (role === "critic") {
    return (
      <ul aria-label="Verdicts" className="flex flex-col gap-2">
        {(data as CriticVerdict).verdicts.map((v) => (
          <li key={v.claimId} className="flex flex-col gap-1 border-b border-line pb-2">
            <span className="font-mono text-2xs text-fg-2">{v.claimId}</span>
            <VerdictLine verdict={v.verdict} rationale={v.rationale} />
          </li>
        ))}
      </ul>
    );
  }
  if (role === "analyst") return <AnalysisBody data={data as Analysis} runId={runId} />;
  if (role === "synthesizer") return <ReportBody data={data as Report} passages={passages} />;
  return <PlanBody data={data as Plan} />;
}
