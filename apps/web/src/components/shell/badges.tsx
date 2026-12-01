import { Tag } from "../ui/status-pill";

/** Shown on every page: the data is synthetic and the model provider is named. Replay adds the date of its recordings. */
export function Badges({
  provider,
  recordedOn = null,
}: {
  provider: string;
  recordedOn?: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-b border-line px-4 py-2 md:px-6">
      <Tag>Synthetic data</Tag>
      <Tag>{`AI: ${provider}`}</Tag>
      {recordedOn ? <Tag>{`Recorded ${recordedOn}`}</Tag> : null}
    </div>
  );
}
