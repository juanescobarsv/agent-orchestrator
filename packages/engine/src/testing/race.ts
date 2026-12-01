export async function raceN<T>(
  n: number,
  fn: (index: number) => Promise<T>,
): Promise<PromiseSettledResult<T>[]> {
  return Promise.allSettled(Array.from({ length: n }, (_, i) => fn(i)));
}

export const fulfilled = <T>(rs: PromiseSettledResult<T>[]): T[] =>
  rs.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
