import { clamp, mulberry32, poisson } from "./dates";
import type { Forecast, HistogramBucket } from "./types";

export interface SimNode {
  id: string;
  dueOffset: number | null;
  startOffset: number;
  score: number;
  paused: boolean;
}

export interface CapacityModel {
  perDay: number;
  byWeekday: number[];
  source: "history" | "weekday" | "default";
  /** 单日可完成数量的上限，取自历史分布的高分位，而不是写死的 6。 */
  dailyCap: number;
  /** 28 天的日均完成量。 */
  baseline: number;
}

const DEFAULT_CAPACITY = 2;

/**
 * 产能模型：以最近 28 天的完成记录估计日均产能，再按星期几细分（样本向总体均值收缩），
 * 历史不足时退回保守默认值——不再因为“待办越多”而把产能估高。
 */
export function capacityModel(completions: number[], weekdayOfIndex: number[]): CapacityModel {
  const window = 28;
  const series = completions.slice(-window);
  const total = series.reduce((s, v) => s + v, 0);
  const days = series.length || 1;
  const baseline = total / days;

  if (total < 3) {
    return {
      perDay: DEFAULT_CAPACITY,
      byWeekday: new Array<number>(7).fill(DEFAULT_CAPACITY),
      source: "default",
      dailyCap: 4,
      baseline: 0,
    };
  }

  const weekdaySum = new Array<number>(7).fill(0);
  const weekdayN = new Array<number>(7).fill(0);
  for (let i = 0; i < series.length; i++) {
    const w = weekdayOfIndex[i] ?? 0;
    weekdaySum[w] += series[i] ?? 0;
    weekdayN[w] += 1;
  }
  const shrink = 3;
  const byWeekday = weekdaySum.map((sum, w) => (sum + baseline * shrink) / ((weekdayN[w] || 0) + shrink));
  // 下限只防 0：真实历史可能就低，不能为了好看把产能抬上去
  const perDay = clamp(baseline, 0.3, 12);

  // 高分位：把 28 天里有完成记录的日子排序取 90 分位，作为单日上限的参考
  const nonZero = series.filter((v) => v > 0).sort((a, b) => a - b);
  const q90 = nonZero.length ? nonZero[Math.min(nonZero.length - 1, Math.floor(nonZero.length * 0.9))]! : Math.ceil(perDay);
  const dailyCap = clamp(Math.max(2, Math.ceil(Math.max(q90, perDay) * 1.5)), 2, 30);

  return {
    perDay,
    byWeekday: byWeekday.map((v) => clamp(v, 0.2, 12)),
    source: total >= 14 ? "weekday" : "history",
    dailyCap,
    baseline,
  };
}

export interface SimInput {
  nodes: SimNode[];
  /** 依赖边，from 必须先完成。只含参与推演的节点。 */
  preds: Map<string, string[]>;
  succ: Map<string, string[]>;
  capacity: CapacityModel;
  seed: number;
  runs: number;
  horizon: number;
  /** 每个推演日对应的星期几（0–6）。 */
  weekdayOfDay: number[];
  /** 卡在暂停事项后、永远不会被解锁的事项中，截止日在窗口内的数量（必然错过，计入履约分母）。 */
  doomedDue: number;
  /** 同上，但属于已逾期的数量（计入逾期分母，且必然消化不掉）。 */
  doomedOverdue: number;
}

export interface SimResult {
  forecast: Forecast;
  /** 每个节点在各次推演中的完成日分布：-1 表示未完成。仅用于测试与调试。 */
  completionRate: Map<string, number>;
}

export function simulate(input: SimInput): SimResult {
  const { nodes, preds, succ, capacity, seed, runs, horizon, weekdayOfDay, doomedDue, doomedOverdue } = input;
  const m = nodes.length;
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const predIdx: number[][] = nodes.map((n) => {
    const out: number[] = [];
    for (const p of preds.get(n.id) ?? []) {
      const i = index.get(p);
      if (i !== undefined) out.push(i);
    }
    return out;
  });
  const succIdx: number[][] = nodes.map((n) => {
    const out: number[] = [];
    for (const next of succ.get(n.id) ?? []) {
      const i = index.get(next);
      if (i !== undefined) out.push(i);
    }
    return out;
  });
  const dueOffset = nodes.map((n) => (n.dueOffset === null ? Number.POSITIVE_INFINITY : n.dueOffset));
  const startOffset = nodes.map((n) => n.startOffset);
  // 排序：先按截止日，再按星等；模拟按这个顺序取“最该做的”
  const order = nodes.map((_, i) => i).sort((a, b) => {
    if (dueOffset[a] !== dueOffset[b]) return dueOffset[a]! < dueOffset[b]! ? -1 : 1;
    return nodes[b]!.score - nodes[a]!.score;
  });

  const remainingCounts = new Array<number>(m + 1).fill(0);
  const dailyTotals = new Array<number>(horizon).fill(0);
  const completionDay = new Int16Array(m);
  const predCount = new Int16Array(m);
  const done = new Uint8Array(m);
  const completionHits = new Int32Array(m);
  let onTimeHit = 0;
  let onTimeRuns = 0;
  let overdueHit = 0;
  let remainingTotal = 0;
  let remainingSqTotal = 0;
  let clearRuns = 0;

  if (m === 0) {
    remainingCounts[0] = runs;
    clearRuns = runs;
    const buckets = makeBuckets(remainingCounts, m, runs);
    const modeBucket = buckets.find((b) => b.mode) ?? buckets[0]!;
    // 没有可执行事项时，卡在暂停之后的事项仍然存在：它们必然错过，不能让概率假装成 100%。
    const sample = doomedDue;
    return {
      forecast: {
        runs,
        horizon,
        histogram: buckets,
        expectedRemaining: 0,
        clearProb: 1,
        onTimeProb: sample > 0 ? 0 : 1,
        onTimeSample: sample,
        overdueClearProb: doomedOverdue > 0 ? 0 : 1,
        overdueSample: doomedOverdue,
        convergence: modeBucket.prob,
        spread: 0,
        dailyDone: dailyTotals.slice(),
        bestDayOffset: 0,
        bestDayCount: 0,
        capacityPerDay: capacity.perDay,
        capacitySource: capacity.source,
        seed,
      },
      completionRate: new Map(),
    };
  }

  const rng = mulberry32(seed || 1);
  const dueThisWindow: number[] = [];
  let overdueInSim = 0;
  for (let i = 0; i < m; i++) {
    const d = dueOffset[i]!;
    if (d >= 0 && d < horizon) dueThisWindow.push(i);
    if (d < 0) overdueInSim++;
  }
  const overdueCount = overdueInSim + doomedOverdue;
  const dueCount = dueThisWindow.length + doomedDue;

  for (let run = 0; run < runs; run++) {
    done.fill(0);
    completionDay.fill(-1);
    for (let i = 0; i < m; i++) predCount[i] = predIdx[i]!.length;
    let doneInRun = 0;

    for (let day = 0; day < horizon; day++) {
      const weekday = weekdayOfDay[day] ?? 0;
      const mean = capacity.byWeekday[weekday] ?? capacity.perDay;
      const weather = 0.72 + rng() * 0.68;
      const cap = Math.min(poisson(mean * weather, rng), capacity.dailyCap, m - doneInRun);
      if (cap <= 0) continue;
      let doneToday = 0;
      for (let step = 0; step < cap; step++) {
        let picked = -1;
        for (const idx of order) {
          if (done[idx]) continue;
          if (predCount[idx]! > 0) continue;
          if (startOffset[idx]! > day) continue;
          picked = idx;
          break;
        }
        if (picked < 0) break;
        done[picked] = 1;
        completionDay[picked] = day;
        doneToday++;
        doneInRun++;
        completionHits[picked] = completionHits[picked]! + 1;
        // 只更新直接后继的依赖计数
        for (const next of succIdx[picked]!) predCount[next] = predCount[next]! - 1;
      }
      dailyTotals[day] = dailyTotals[day]! + doneToday;
    }

    const remaining = m - doneInRun;
    remainingCounts[remaining] = remainingCounts[remaining]! + 1;
    remainingTotal += remaining;
    remainingSqTotal += remaining * remaining;
    if (remaining === 0) clearRuns++;

    // 到期履约：只统计截止日落在窗口内的事项
    for (const i of dueThisWindow) {
      const d = completionDay[i]!;
      if (d >= 0 && d <= dueOffset[i]!) onTimeHit++;
    }
    // 卡死的事项：截止日在窗口内就是一次必然错过
    onTimeRuns += dueCount;
    // 逾期消化：七天内完成了多少已逾期事项
    for (let i = 0; i < m; i++) {
      if (dueOffset[i]! < 0 && completionDay[i]! >= 0) overdueHit++;
    }
  }

  const buckets = makeBuckets(remainingCounts, m, runs);
  const modeBucket = buckets.find((b) => b.mode) ?? buckets[0]!;
  const meanRemaining = remainingTotal / runs;
  const variance = Math.max(0, remainingSqTotal / runs - meanRemaining * meanRemaining);
  const dailyDone = dailyTotals.map((v) => v / runs);
  let bestDayOffset = 0;
  for (let i = 1; i < horizon; i++) if ((dailyDone[i] ?? 0) > (dailyDone[bestDayOffset] ?? 0)) bestDayOffset = i;

  const completionRate = new Map<string, number>();
  for (let i = 0; i < m; i++) completionRate.set(nodes[i]!.id, completionHits[i]! / runs);

  return {
    forecast: {
      runs,
      horizon,
      histogram: buckets,
      expectedRemaining: meanRemaining,
      clearProb: clearRuns / runs,
      onTimeProb: onTimeRuns === 0 ? 1 : onTimeHit / onTimeRuns,
      onTimeSample: dueCount,
      overdueClearProb: overdueCount === 0 ? 1 : overdueHit / (overdueCount * runs),
      overdueSample: overdueCount,
      convergence: modeBucket.prob,
      spread: Math.sqrt(variance),
      dailyDone,
      bestDayOffset,
      bestDayCount: dailyDone[bestDayOffset] ?? 0,
      capacityPerDay: capacity.perDay,
      capacitySource: capacity.source,
      seed,
    },
    completionRate,
  };
}

function makeBuckets(counts: number[], m: number, runs: number): HistogramBucket[] {
  const raw: { label: string; min: number; max: number; count: number }[] = [];
  if (m <= 10) {
    for (let i = 0; i <= m; i++) raw.push({ label: String(i), min: i, max: i, count: counts[i] ?? 0 });
  } else {
    for (let i = 0; i <= 7; i++) raw.push({ label: String(i), min: i, max: i, count: counts[i] ?? 0 });
    let tail = 0;
    for (let i = 8; i <= m; i++) tail += counts[i] ?? 0;
    raw.push({ label: "8+", min: 8, max: m, count: tail });
  }
  let modeAt = 0;
  for (let i = 1; i < raw.length; i++) if (raw[i]!.count > raw[modeAt]!.count) modeAt = i;
  return raw.map((b, i) => ({
    label: b.label,
    min: b.min,
    max: b.max,
    count: b.count,
    prob: runs === 0 ? 0 : b.count / runs,
    mode: i === modeAt,
  }));
}