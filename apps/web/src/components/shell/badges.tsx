import { Tag } from "../ui/status-pill";

/** Shown on every page: the data is synthetic and the model provider is named. */
export function Badges({ provider }: { provider: string }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-b border-line px-4 py-2 md:px-6">
      <Tag>Synthetic data</Tag>
      <Tag>{`AI: ${provider}`}</Tag>
    </div>
  );
}
