export type DagNode = { key: string; dependsOn: readonly string[] };

export function topoOrder(nodes: readonly DagNode[]): string[] {
  const keys = new Set(nodes.map((n) => n.key));
  const indegree = new Map(nodes.map((n) => [n.key, 0]));
  const children = new Map<string, string[]>(nodes.map((n) => [n.key, []]));
  for (const n of nodes) {
    for (const dep of n.dependsOn) {
      if (!keys.has(dep)) throw new Error(`unknown dependency ${dep} of ${n.key}`);
      indegree.set(n.key, (indegree.get(n.key) ?? 0) + 1);
      children.get(dep)?.push(n.key);
    }
  }
  const queue = nodes.filter((n) => indegree.get(n.key) === 0).map((n) => n.key);
  const order: string[] = [];
  for (let i = 0; i < queue.length; i++) {
    const key = queue[i] as string;
    order.push(key);
    for (const child of children.get(key) ?? []) {
      const left = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, left);
      if (left === 0) queue.push(child);
    }
  }
  if (order.length !== nodes.length) throw new Error("cycle in dependency graph");
  return order;
}

export function transitiveDependents(nodes: readonly DagNode[], key: string): string[] {
  const reached = new Set<string>();
  const stack = [key];
  while (stack.length) {
    const cur = stack.pop() as string;
    for (const n of nodes) {
      if (n.dependsOn.includes(cur) && !reached.has(n.key)) {
        reached.add(n.key);
        stack.push(n.key);
      }
    }
  }
  return nodes.filter((n) => reached.has(n.key)).map((n) => n.key);
}

function depths(nodes: readonly DagNode[]): Map<string, number> {
  const depth = new Map<string, number>();
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  for (const key of topoOrder(nodes)) {
    const deps = byKey.get(key)?.dependsOn ?? [];
    depth.set(key, deps.length ? Math.max(...deps.map((d) => depth.get(d) ?? 0)) + 1 : 0);
  }
  return depth;
}

export function layers(nodes: readonly DagNode[]): string[][] {
  const depth = depths(nodes);
  const out: string[][] = [];
  for (const n of nodes) (out[depth.get(n.key) ?? 0] ??= []).push(n.key);
  return out;
}

export const width = (nodes: readonly DagNode[]): number =>
  Math.max(0, ...layers(nodes).map((l) => l.length));

export function criticalPath(
  nodes: readonly DagNode[],
  weight: (node: DagNode) => number = () => 1,
): string[] {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const best = new Map<string, { cost: number; prev?: string }>();
  for (const key of topoOrder(nodes)) {
    const node = byKey.get(key) as DagNode;
    let prev: string | undefined;
    let cost = 0;
    for (const dep of node.dependsOn) {
      const c = best.get(dep)?.cost ?? 0;
      if (c > cost) {
        cost = c;
        prev = dep;
      }
    }
    best.set(key, { cost: cost + weight(node), prev });
  }
  let end: string | undefined;
  let max = -Infinity;
  for (const [key, { cost }] of best) {
    if (cost > max) {
      max = cost;
      end = key;
    }
  }
  const path: string[] = [];
  for (let k = end; k !== undefined; k = best.get(k)?.prev) path.unshift(k);
  return path;
}
