export function DemoBanner() {
  return (
    <div
      role="status"
      data-testid="demo-banner"
      className="sticky top-0 z-40 border-b border-line-strong bg-surface px-4 py-2 text-center text-sm font-medium text-fg md:px-6"
    >
      Public demo: read-only, recorded data
    </div>
  );
}
