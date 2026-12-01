import { layers, type DagNode } from "@orchestrator/shared";

export const NODE_W = 208;
export const NODE_H = 68;
const GAP_X = 64;
const GAP_Y = 16;
const PAD = 8;

export type LaidNode = { key: string; x: number; y: number };
export type LaidEdge = { from: string; to: string; x1: number; y1: number; x2: number; y2: number };
export type DagLayout = { nodes: LaidNode[]; edges: LaidEdge[]; width: number; height: number };

export function layoutDag(nodes: readonly DagNode[]): DagLayout {
  const cols = layers(nodes);
  const pos = new Map<string, LaidNode>();
  cols.forEach((col, c) =>
    col?.forEach((key, r) =>
      pos.set(key, { key, x: PAD + c * (NODE_W + GAP_X), y: PAD + r * (NODE_H + GAP_Y) }),
    ),
  );
  const edges: LaidEdge[] = [];
  for (const n of nodes) {
    const to = pos.get(n.key);
    for (const dep of n.dependsOn) {
      const from = pos.get(dep);
      if (!from || !to) continue;
      edges.push({
        from: dep,
        to: n.key,
        x1: from.x + NODE_W,
        y1: from.y + NODE_H / 2,
        x2: to.x,
        y2: to.y + NODE_H / 2,
      });
    }
  }
  const rows = Math.max(0, ...cols.map((c) => c?.length ?? 0));
  return {
    nodes: [...pos.values()],
    edges,
    width: PAD * 2 + cols.length * NODE_W + Math.max(0, cols.length - 1) * GAP_X,
    height: PAD * 2 + rows * NODE_H + Math.max(0, rows - 1) * GAP_Y,
  };
}
