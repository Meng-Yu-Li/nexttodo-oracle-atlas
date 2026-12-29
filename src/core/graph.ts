import type { Edge, GraphResult } from "./types";

export interface GraphInput {
  id: string;
  urgency: number;
  score: number;
}

interface RawDep {
  before: string;
  after: string;
}

/** 迭代版 Tarjan：3000 个事项也不会爆栈。 */
function stronglyConnected(ids: string[], succ: Map<string, string[]>): Map<string, number> {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const comp = new Map<string, number>();
  let counter = 0;
  let compCount = 0;

  for (const root of ids) {
    if (index.has(root)) continue;
    const work: { id: string; next: number }[] = [{ id: root, next: 0 }];
    index.set(root, counter);
    low.set(root, counter);
    counter++;
    stack.push(root);
    onStack.add(root);

    while (work.length) {
      const frame = work[work.length - 1]!;
      const children = succ.get(frame.id) ?? [];
      if (frame.next < children.length) {
        const child = children[frame.next]!;
        frame.next++;
        if (!index.has(child)) {
          index.set(child, counter);
          low.set(child, counter);
          counter++;
          stack.push(child);
          onStack.add(child);
          work.push({ id: child, next: 0 });
        } else if (onStack.has(child)) {
          low.set(frame.id, Math.min(low.get(frame.id)!, index.get(child)!));
        }
        continue;
      }
      // 所有子节点处理完，回填父节点
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.id, Math.min(low.get(parent.id)!, low.get(frame.id)!));
      if (low.get(frame.id) === index.get(frame.id)) {
        while (true) {
          const top = stack.pop()!;
          onStack.delete(top);
          comp.set(top, compCount);
          if (top === frame.id) break;
        }
        compCount++;
      }
    }
  }
  return comp;
}

/**
 * 因果图：去重边、找强连通分量（循环依赖）、给出去掉自身的上下游数量、
 * 拓扑序与最长未完成依赖链。
 *
 * 循环依赖不再靠“排不下去就按紧迫度追加”掩盖：循环内部的节点被标记，
 * 既不计入上下游数量，也不进入命脉路径。
 */
export function buildGraph(inputs: GraphInput[], deps: RawDep[]): GraphResult {
  const ids = inputs.map((n) => n.id);
  const idSet = new Set(ids);
  const byId = new Map(inputs.map((n) => [n.id, n]));
  const succ = new Map<string, string[]>(ids.map((id) => [id, []]));
  const preds = new Map<string, string[]>(ids.map((id) => [id, []]));
  const edges: Edge[] = [];
  const seen = new Set<string>();

  for (const dep of deps) {
    if (!dep || dep.before === dep.after) continue;
    if (!idSet.has(dep.before) || !idSet.has(dep.after)) continue;
    const key = `${dep.before}>${dep.after}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ from: dep.before, to: dep.after });
    succ.get(dep.before)!.push(dep.after);
    preds.get(dep.after)!.push(dep.before);
  }
  for (const list of succ.values()) list.sort();
  for (const list of preds.values()) list.sort();

  const comp = stronglyConnected(ids, succ);
  const compMembers = new Map<number, string[]>();
  for (const id of ids) {
    const c = comp.get(id)!;
    if (!compMembers.has(c)) compMembers.set(c, []);
    compMembers.get(c)!.push(id);
  }
  const cycles = [...compMembers.values()].filter((members) => members.length > 1);
  const inCycle = new Set<string>();
  for (const members of cycles) for (const id of members) inCycle.add(id);

  // 缩点后的 DAG
  const compIds = [...compMembers.keys()];
  const compSucc = new Map<number, number[]>(compIds.map((c) => [c, []]));
  const compPred = new Map<number, number[]>(compIds.map((c) => [c, []]));
  const compEdgeSeen = new Set<string>();
  for (const edge of edges) {
    const a = comp.get(edge.from)!;
    const b = comp.get(edge.to)!;
    if (a === b) continue;
    const key = `${a}>${b}`;
    if (compEdgeSeen.has(key)) continue;
    compEdgeSeen.add(key);
    compSucc.get(a)!.push(b);
    compPred.get(b)!.push(a);
  }

  const compWeight = (c: number) => {
    const members = compMembers.get(c)!;
    let best = 0;
    for (const id of members) best = Math.max(best, byId.get(id)!.urgency + byId.get(id)!.score * 0.01);
    return best;
  };

  // 缩点拓扑序（Kahn + 优先级），分量内部按紧迫度排序
  const indeg = new Map<number, number>(compIds.map((c) => [c, compPred.get(c)!.length]));
  const ready = compIds.filter((c) => (indeg.get(c) ?? 0) === 0).sort((a, b) => compWeight(b) - compWeight(a));
  const compOrder: number[] = [];
  while (ready.length) {
    const c = ready.shift()!;
    compOrder.push(c);
    for (const next of compSucc.get(c) ?? []) {
      const d = (indeg.get(next) ?? 0) - 1;
      indeg.set(next, d);
      if (d === 0) {
        ready.push(next);
        ready.sort((a, b) => compWeight(b) - compWeight(a));
      }
    }
  }
  // 理论上缩点后无环，这里只是防御
  if (compOrder.length < compIds.length) {
    const placed = new Set(compOrder);
    for (const c of compIds) if (!placed.has(c)) compOrder.push(c);
  }

  const order: string[] = [];
  for (const c of compOrder) {
    const members = [...compMembers.get(c)!].sort((a, b) => byId.get(b)!.urgency - byId.get(a)!.urgency);
    for (const id of members) order.push(id);
  }

  // 上下游：在缩点图上做可达性，再按分量成员数累计，最后扣掉自己
  const reachCache = new Map<number, Set<number>>();
  const reach = (start: number, map: Map<number, number[]>): Set<number> => {
    const cached = reachCache.get(start * 100_000 + (map === compSucc ? 1 : 2));
    if (cached) return cached;
    const seenComps = new Set<number>();
    const stack = [...(map.get(start) ?? [])];
    while (stack.length) {
      const c = stack.pop()!;
      if (seenComps.has(c)) continue;
      seenComps.add(c);
      for (const next of map.get(c) ?? []) stack.push(next);
    }
    reachCache.set(start * 100_000 + (map === compSucc ? 1 : 2), seenComps);
    return seenComps;
  };

  const counts = new Map<string, { downstream: number; upstream: number }>();
  for (const id of ids) {
    const c = comp.get(id)!;
    let downstream = 0;
    for (const other of reach(c, compSucc)) downstream += compMembers.get(other)!.length;
    let upstream = 0;
    for (const other of reach(c, compPred)) upstream += compMembers.get(other)!.length;
    counts.set(id, { downstream, upstream });
  }

  // 最长未完成依赖链：只在性质良好的单点分量上做 DP
  const chainLen = new Map<number, number>();
  const chainPrev = new Map<number, number | null>();
  for (const c of compOrder) {
    const clean = (compMembers.get(c)?.length ?? 0) === 1;
    if (!clean) {
      chainLen.set(c, 0);
      chainPrev.set(c, null);
      continue;
    }
    let best = 0;
    let from: number | null = null;
    for (const p of compPred.get(c) ?? []) {
      const len = chainLen.get(p) ?? 0;
      if (len > best) {
        best = len;
        from = p;
      }
    }
    chainLen.set(c, best + 1);
    chainPrev.set(c, from);
  }
  let bestComp: number | null = null;
  let bestLen = 0;
  let bestScore = -Infinity;
  for (const c of compOrder) {
    const len = chainLen.get(c) ?? 0;
    if (len === 0) continue;
    const members = compMembers.get(c)!;
    const node = byId.get(members[0]!)!;
    const score = node.urgency + node.score * 0.01;
    if (len > bestLen || (len === bestLen && score > bestScore)) {
      bestLen = len;
      bestScore = score;
      bestComp = c;
    }
  }
  const chain: string[] = [];
  if (bestComp !== null && bestLen > 1) {
    let cur: number | null = bestComp;
    const guard = new Set<number>();
    while (cur !== null && !guard.has(cur)) {
      guard.add(cur);
      chain.unshift(compMembers.get(cur)![0]!);
      cur = chainPrev.get(cur) ?? null;
    }
  }

  return { edges, preds, succ, order, chain, cycles, inCycle, counts };
}