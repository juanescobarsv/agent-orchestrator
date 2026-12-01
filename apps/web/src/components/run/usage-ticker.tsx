export function UsageTicker({ used, budget }: { used: number; budget: number }) {
  const pct = budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0;
  return (
    <span data-testid="usage-ticker" className="flex items-center gap-2 font-mono">
      <progress value={used} max={budget} aria-label="Tokens used" className="h-1.5 w-24" />
      <span>
        {used.toLocaleString("en-US")} / {budget.toLocaleString("en-US")} tokens ({pct}%)
      </span>
    </span>
  );
}
