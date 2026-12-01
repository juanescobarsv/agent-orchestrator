export interface Interval {
  value: number;
  lo: number;
  hi: number;
  /** Denominator behind the interval. */
  n: number;
}

/** Wilson score interval for k successes in n trials (z = 1.96 gives 95%). n = 0 gives 0 with the full 0..1 range. */
export function wilson(k: number, n: number, z = 1.96): Interval {
  if (n === 0) return { value: 0, lo: 0, hi: 1, n: 0 };
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { value: p, lo: Math.max(0, center - half), hi: Math.min(1, center + half), n };
}

export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}
