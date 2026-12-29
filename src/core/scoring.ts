import { clamp, daysBetweenWeeks } from "./dates";
import type { AtlasNode, WeatherKey } from "./types";

/** 紧迫度：从“已逾期”到“很久以后”单调下降，不再出现 7 天比 8 天更松的跳变。 */
export function urgencyOf(dueOffset: number | null, ageDays: number, urgentTag: boolean, waiting: boolean, paused: boolean): number {
  let urgency: number;
  if (dueOffset === null) urgency = 32 + Math.min(8, Math.max(0, ageDays) * 0.25);
  else if (dueOffset < 0) urgency = 112 + Math.min(30, -dueOffset * 1.6);
  else if (dueOffset === 0) urgency = 96;
  else if (dueOffset <= 7) urgency = 96 - (46 * dueOffset) / 7;
  else if (dueOffset <= 30) urgency = 50 - (18 * (dueOffset - 7)) / 23;
  else urgency = 32;
  if (urgentTag) urgency += 12;
  if (waiting) urgency -= 8;
  if (paused) urgency -= 26;
  return clamp(urgency, 4, 150);
}

/**
 * 节律：以软上限的对数曲线衡量“最近七天做了多少”，再用与前一周的对比做小幅修正。
 * 四项完成量不会直接把节律顶到 100，也不会因为此前七天为 0 就奖励满分。
 */
export function momentumOf(recent7: number, prev7: number): number {
  const base = 100 * (1 - Math.exp(-Math.max(0, recent7) / 12));
  const trend = daysBetweenWeeks(recent7, prev7) * 8;
  return clamp(Math.round(base + trend), 8, 96);
}

/** 引力：谁是今日奇点。 */
export function gravityOf(node: Pick<AtlasNode, "urgency" | "downstream">, onChain: boolean): number {
  return node.urgency + node.downstream * 16 + (onChain ? 8 : 0);
}

export function pressureOf(input: {
  live: boolean;
  overdue: number;
  dueToday: number;
  dueSoon: number;
  waiting: number;
  stuck: number;
  active: number;
  clearProb: number;
  onTimeProb: number;
  onTimeSample: number;
  bottleneckDownstream: number;
}): number {
  if (!input.live) return 0;
  const onTimeRisk = input.onTimeSample > 0 ? (1 - input.onTimeProb) * 15 : 0;
  return clamp(
    Math.round(
      input.overdue * 8 +
        input.dueToday * 5 +
        input.dueSoon * 2 +
        input.waiting * 1 +
        input.stuck * 6 +
        input.active * 0.8 +
        (1 - input.clearProb) * 20 +
        onTimeRisk +
        Math.min(8, input.bottleneckDownstream * 1.5),
    ),
    3,
    98,
  );
}

export function destinyOf(live: boolean, momentum: number, pressure: number, clearProb: number, onTimeProb: number, onTimeSample: number): number {
  if (!live) return 0;
  const onTime = onTimeSample > 0 ? onTimeProb : clearProb;
  const flow = clearProb * 0.55 + onTime * 0.45;
  const balance = 100 - pressure;
  return clamp(Math.round(momentum * 0.26 + flow * 100 * 0.38 + balance * 0.36), 1, 99);
}

export function weatherOf(input: {
  live: boolean;
  pressure: number;
  momentum: number;
  overdue: number;
  dueToday: number;
  stuck: number;
}): WeatherKey {
  if (!input.live) return "still";
  if (input.pressure >= 68) return "storm";
  if (input.pressure >= 48) return "cloud";
  if (input.overdue === 0 && input.stuck === 0 && input.dueToday === 0 && input.pressure < 28) return "clear";
  if (input.momentum >= 66 && input.pressure < 42) return "flow";
  return input.momentum >= 54 ? "flow" : "cloud";
}