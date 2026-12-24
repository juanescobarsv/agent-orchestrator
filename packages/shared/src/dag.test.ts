import { describe, expect, it } from "vitest";
import { criticalPath, layers, topoOrder, transitiveDependents, width, type DagNode } from "./dag";

const node = (key: string, ...dependsOn: string[]): DagNode => ({ key, dependsOn });

const diamond = [node("a"), node("b", "a"), node("c", "a"), node("d", "b", "c")];
const chain = [node("a"), node("b", "a"), node("c", "b")];
const wide = [node("r"), node("x", "r"), node("y", "r"), node("z", "r"), node("s", "x", "y", "z")];

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe("dag", () => {
  it("topoOrder puts dependencies first and throws on a cycle", () => {
    expect(topoOrder(diamond)).toEqual(["a", "b", "c", "d"]);
    expect(() => topoOrder([node("a", "b"), node("b", "a")])).toThrow(/cycle/);
  });

  it("matches hand-computed values on 3 fixtures", () => {
    expect(layers(diamond)).toEqual([["a"], ["b", "c"], ["d"]]);
    expect(width(diamond)).toBe(2);
    expect(criticalPath(diamond)).toEqual(["a", "b", "d"]);
    expect(transitiveDependents(diamond, "a")).toEqual(["b", "c", "d"]);
    expect(transitiveDependents(diamond, "b")).toEqual(["d"]);
    expect(transitiveDependents(diamond, "d")).toEqual([]);

    expect(layers(chain)).toEqual([["a"], ["b"], ["c"]]);
    expect(width(chain)).toBe(1);
    expect(criticalPath(chain)).toEqual(["a", "b", "c"]);

    expect(width(wide)).toBe(3);
    expect(layers(wide)[1]).toEqual(["x", "y", "z"]);
    expect(criticalPath(wide, (n) => (n.key === "z" ? 5 : 1))).toEqual(["r", "z", "s"]);
  });

  it("places a node one layer below its deepest dependency whatever the listing order", () => {
    const uneven = [
      node("a"),
      node("b", "a"),
      node("c", "b"),
      node("d", "a", "c"),
      node("e", "c", "a"),
    ];
    expect(layers(uneven)).toEqual([["a"], ["b"], ["c"], ["d", "e"]]);
  });

  it("transitiveDependents equals brute-force reachability on 20 seeded random DAGs", () => {
    let nonEmpty = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const rand = rng(seed);
      const n = 8 + Math.floor(rand() * 8);
      const nodes = Array.from({ length: n }, (_, i) =>
        node(`n${i}`, ...Array.from({ length: i }, (_, j) => `n${j}`).filter(() => rand() < 0.25)),
      );
      for (const { key } of nodes) {
        const reach = new Set<string>();
        const stack = [key];
        while (stack.length) {
          const cur = stack.pop() as string;
          for (const m of nodes) {
            if (m.dependsOn.includes(cur) && !reach.has(m.key)) {
              reach.add(m.key);
              stack.push(m.key);
            }
          }
        }
        expect([...transitiveDependents(nodes, key)].sort()).toEqual([...reach].sort());
        nonEmpty += reach.size;
      }
    }
    expect(nonEmpty).toBeGreaterThan(0);
  });
});
