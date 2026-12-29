import { addDays, clamp, shorten, weekdayName } from "./dates";
import type {
  AdviceItem,
  Analysis,
  AtlasNode,
  BadgeColor,
  BadgeSpec,
  ChartState,
  FolderStat,
  Forecast,
  Lang,
  MarkSpec,
  Role,
} from "./types";

export const ROLE_TABLE: Record<Role, { zh: string; en: string; color: BadgeColor; rank: number; place?: "title" }> = {
  singularity: { zh: "奇点", en: "Singular", color: "error", rank: 10, place: "title" },
  quick: { zh: "速战", en: "QuickWin", color: "primary", rank: 20 },
  critical: { zh: "命脉", en: "Lifeline", color: "warn", rank: 30 },
  spark: { zh: "星火", en: "Spark", color: "primary", rank: 40 },
};

export function roleBadge(role: Role, lang: Lang): BadgeSpec {
  const item = ROLE_TABLE[role];
  return {
    text: lang === "zh" ? item.zh : item.en,
    color: item.color,
    rank: item.rank,
    ...(item.place ? { place: item.place } : {}),
  };
}

export const WEATHER_TABLE: Record<string, { zh: [string, string]; en: [string, string] }> = {
  still: { zh: ["静夜", "星野无声，正是聚气之时"], en: ["Still Night", "The field is silent: gather energy"] },
  storm: {
    zh: ["雷劫压境", "负荷过重，只保奇点，其余暂避"],
    en: ["Thunder Overload", "Protect the singularity; let the rest wait"],
  },
  cloud: {
    zh: ["风云翻涌", "多线纠缠，先理清命脉"],
    en: ["Gathering Storm", "Threads tangle: settle the lifeline first"],
  },
  flow: { zh: ["紫气东来", "节律正盛，趁势连破"], en: ["Auspicious Flow", "Momentum is high: ride it and strike"] },
  clear: { zh: ["星河澄明", "心流开阔，今日可稳取"], en: ["Clear Sky", "Open focus: take the field calmly"] },
};

export interface ReadingInput {
  lang: Lang;
  today: string;
  state: ChartState;
  nodes: AtlasNode[];
  nodeById: Record<string, AtlasNode>;
  bottleneck: AtlasNode | null;
  bottleneckActionable: boolean;
  unlockers: AtlasNode[];
  quickWin: AtlasNode | null;
  spark: AtlasNode | null;
  criticalPath: string[];
  forecast: Forecast;
  pressure: number;
  momentum: number;
  overdueCount: number;
  dueTodayCount: number;
  waitingCount: number;
  stuckCount: number;
  stuckNodes: AtlasNode[];
  cycleNodes: string[];
  seed: number;
  folders: FolderStat[];
}

/** 天机判词：保留东方语气，但不把“最长依赖链”说成“最短路径”，也不把概率说成必然。 */
export function omenFor(input: ReadingInput): string {
  const zh = input.lang === "zh";
  if (input.state === "empty") {
    return zh
      ? "星野寂静，万象待启。先在接下来里添一件事项，让第一颗星亮起。"
      : "The sky is still. Add a task in Next and let the first star ignite.";
  }
  if (input.state === "paused-only") {
    return zh
      ? "诸星皆眠。天机只读在轨的星体：唤醒一件待办，星盘才会重新转动。"
      : "Every star sleeps. The chart reads only stars in orbit: wake one task and the sky turns again.";
  }
  const { bottleneck, quickWin, forecast, overdueCount, stuckCount, criticalPath } = input;
  const topTitle = bottleneck ? shorten(bottleneck.title, zh ? 13 : 22) : "";
  const quickTitle = quickWin ? shorten(quickWin.title, zh ? 13 : 22) : topTitle;
  const lead = input.unlockers[0];
  if (!input.bottleneckActionable) {
    const next = lead ?? quickWin ?? input.nodes.find((node) => node.actionable);
    if (next)
      return zh
        ? "先做「" + shorten(next.title, 15) + "」，" + (lead ? "为奇点解锁。" : "等候中的事项暂缓。")
        : "Start with “" +
            shorten(next.title, 22) +
            "”. " +
            (lead ? "It moves the bottleneck forward." : "Leave waiting tasks for later.");
    return zh
      ? "暂无可开工事项，先检查开始时间、暂停状态和前置依赖。"
      : "Nothing is ready yet. Check start times, paused tasks and prerequisites.";
  }
  const bestDayName = weekdayName(addDays(input.today, forecast.bestDayOffset), input.lang);
  const clearPct = Math.round(forecast.clearProb * 100);
  const templates: string[] = [];

  {
    const downText = zh
      ? bottleneck && bottleneck.downstream > 0
        ? `下游 ${bottleneck.downstream} 项星轨随之松动`
        : "整盘星势皆顺"
      : bottleneck && bottleneck.downstream > 0
        ? `${bottleneck.downstream} downstream tracks loosen`
        : "the whole atlas flows";
    templates.push(
      zh
        ? `紫微星动，「${topTitle}」为今日奇点；此关一破，${downText}。`
        : `The Pole Star stirs: “${topTitle}” is today's singularity. Break it, and ${downText}.`,
    );
  }
  if (quickWin && quickWin.id !== bottleneck?.id) {
    templates.push(
      zh
        ? `三千时间线里，${bestDayName}的预计完成量最高；宜先拿「${quickTitle}」这样没有下游牵累的一件，再回头啃奇点。`
        : `Across three thousand timelines ${bestDayName} carries the most expected completions. Take “${quickTitle}”, which has nothing waiting behind it, then return to the singularity.`,
    );
  }
  if (stuckCount > 0) {
    const stuckTitle = input.stuckNodes[0] ? shorten(input.stuckNodes[0].title, zh ? 13 : 22) : "";
    templates.push(
      zh
        ? `另有 ${stuckCount} 项卡在暂停的事项之后（如「${stuckTitle}」）；不唤醒上游，它们不会自己浮上来。`
        : `${stuckCount} task${stuckCount === 1 ? "" : "s"} sit behind paused ones (e.g. “${stuckTitle}”). Nothing floats up until the upstream wakes.`,
    );
  }
  if (overdueCount > 0) {
    templates.push(
      zh
        ? `星盘见 ${overdueCount} 缕旧缘未了；七天内能消化其中 ${Math.round(forecast.overdueClearProb * 100)}%。勿散光，先破「${topTitle}」。`
        : `${overdueCount} old threads hang unresolved; seven days may digest ${Math.round(forecast.overdueClearProb * 100)}% of them. Waste no light: break “${topTitle}” first.`,
    );
  }
  if (criticalPath.length > 1 && criticalPath[0] === bottleneck?.id) {
    templates.push(
      zh
        ? `因果线自「${topTitle}」起势，命脉长 ${criticalPath.length} 步；按当前节律推演，今日只取第一城。`
        : `The causal chain rises from “${topTitle}” and runs ${criticalPath.length} steps. By today's rhythm, take the first gate only.`,
    );
  }
  if (input.cycleNodes.length > 0) {
    templates.push(
      zh
        ? `星盘里有一处环状因果（${input.cycleNodes.length} 项互相牵制），天机读不出先后；先在 NextTodo 里拆开它。`
        : `A circular causality (${input.cycleNodes.length} tasks) leaves no order to read: untangle it in NextTodo first.`,
    );
  }
  templates.push(
    zh
      ? `按当前节律推演，七天内清盘的概率为 ${clearPct}%，先落子「${quickTitle}」，让气运先转起来。`
      : `There is a ${clearPct}% chance of clearing the workable board in seven days. Play “${quickTitle}” first and set fate in motion.`,
  );
  return templates[input.seed % templates.length] ?? templates[0]!;
}

export function adviceFor(input: ReadingInput): AdviceItem[] {
  const zh = input.lang === "zh";
  const { bottleneck, quickWin, spark, forecast, pressure, waitingCount, nodes, unlockers } = input;
  const advice: AdviceItem[] = [];

  if (input.state === "empty") {
    advice.push({
      kind: "do",
      role: "flow",
      taskId: null,
      text: zh
        ? "添一件最想推进的小事，点亮第一颗星。"
        : "Add one small thing you want to move, and light the first star.",
    });
    return advice;
  }
  if (input.state === "paused-only") {
    advice.push({
      kind: "do",
      role: "flow",
      taskId: null,
      text: zh
        ? "所有事项都被暂停了：先恢复一件，星盘才会重新推演。"
        : "Everything is paused: resume one task and the chart can read again.",
    });
    return advice;
  }

  if (bottleneck) {
    const top = shorten(bottleneck.title, zh ? 13 : 22);
    if (!input.bottleneckActionable && unlockers.length > 0) {
      const lead = unlockers[0]!;
      advice.push({
        kind: "do",
        role: "singularity",
        taskId: lead.id,
        text: zh
          ? `解锁 · 「${shorten(lead.title, 13)}」挡在奇点「${top}」前面，先拆它`
          : `Unlock · “${shorten(lead.title, 22)}” stands before the singularity “${top}”: clear it first`,
      });
    } else if (input.bottleneckActionable) {
      const detail = zh
        ? bottleneck.downstream > 0
          ? `下游 ${bottleneck.downstream} 项等它解锁`
          : "当前星盘引力最高"
        : bottleneck.downstream > 0
          ? `unlocks ${bottleneck.downstream} downstream tasks`
          : "the highest gravity in the atlas";
      advice.push({
        kind: "do",
        role: "singularity",
        taskId: bottleneck.id,
        text: zh ? `破局 · 先攻「${top}」：${detail}` : `Break through · strike “${top}” first: ${detail}`,
      });
    }
  }

  if (quickWin && quickWin.id !== bottleneck?.id) {
    advice.push({
      kind: "do",
      role: "quick",
      taskId: quickWin.id,
      text: zh
        ? `速战 · 「${shorten(quickWin.title, 13)}」现在就能开工、身后没有拖累，先收一个`
        : `Quick win · “${shorten(quickWin.title, 22)}” is free to start with nothing behind it: take it`,
    });
  }

  const available = (n: AtlasNode) => n.actionable && !advice.some((item) => item.taskId === n.id);
  const overdueNodes = nodes.filter((n) => available(n) && n.dueOffset !== null && n.dueOffset < 0);
  if (overdueNodes.length > 0) {
    const oldest = [...overdueNodes].sort((a, b) => (a.dueOffset ?? 0) - (b.dueOffset ?? 0))[0]!;
    if (oldest.id !== bottleneck?.id && oldest.id !== quickWin?.id) {
      advice.push({
        kind: "do",
        role: "account",
        taskId: oldest.id,
        text: zh
          ? `清账 · 「${shorten(oldest.title, 13)}」已逾期 ${oldest.overdueDays} 天，别再让它发光催你`
          : `Clear debt · “${shorten(oldest.title, 20)}” is ${oldest.overdueDays}d overdue: stop letting it glow at you`,
      });
    }
  } else if (spark && available(spark)) {
    advice.push({
      kind: "do",
      role: "spark",
      taskId: spark.id,
      text: zh
        ? `借势 · 「${shorten(spark.title, 13)}」完成后可推进 ${spark.downstream} 项相关事项`
        : `Leverage · completing “${shorten(spark.title, 20)}” moves ${spark.downstream} related task${spark.downstream === 1 ? "" : "s"}`,
    });
  }

  if (advice.length < 3) {
    const next = nodes.find(available);
    if (next) {
      advice.push({
        kind: "do",
        role: "critical",
        taskId: next.id,
        text: zh
          ? `顺势 · 在「${next.folderName}」星域取一颗现在能动的星：「${shorten(next.title, 13)}」`
          : `Follow the current · take a star that can move now in “${next.folderName}”: “${shorten(next.title, 22)}”`,
      });
    }
  }

  if (!advice.length) {
    advice.push({
      kind: "do",
      role: "flow",
      taskId: null,
      text: zh
        ? "先检查开始时间和前置事项，当前没有可开工的事项。"
        : "Nothing is ready yet. Check start times and prerequisites.",
    });
  }
  const stuck = input.stuckNodes[0];
  if (stuck) {
    advice.push({
      kind: "avoid",
      role: "flow",
      taskId: null,
      text: zh
        ? `忌空等：${input.stuckCount} 项卡在暂停事项后，先决定是唤醒还是放弃上游`
        : `Avoid waiting: ${input.stuckCount} task${input.stuckCount === 1 ? "" : "s"} sit behind paused ones. Decide whether to resume or drop the upstream`,
    });
  } else {
    advice.push({
      kind: "avoid",
      role: "flow",
      taskId: null,
      text:
        pressure >= 55
          ? zh
            ? `忌三线开战：星盘负荷 ${pressure}，今日宜集中精力做一件`
            : `Avoid three-front wars: load is ${pressure}; focus on one thing today`
          : waitingCount > 0
            ? zh
              ? "忌硬啃等待中的事项：先拆掉它的前置"
              : "Avoid hacking at waiting tasks: remove their prerequisites first"
            : forecast.onTimeSample > 0 && forecast.onTimeProb < 0.6
              ? zh
                ? `忌继续往后挪：按当前节律，窗口内到期的只有 ${Math.round(forecast.onTimeProb * 100)}% 能按时做完`
                : `Avoid rescheduling again: by today's rhythm only ${Math.round(forecast.onTimeProb * 100)}% of what falls due here finishes on time`
              : zh
                ? "忌反复改计划：星图已标出当前命脉，沿它往前推"
                : "Avoid rewriting the plan: the atlas has marked the lifeline; follow it",
    });
  }
  return advice;
}

/** 日历标记：只在今天起七天内落点。 */
export function marksFor(input: ReadingInput): Record<string, MarkSpec> {
  const zh = input.lang === "zh";
  const marks: Record<string, MarkSpec> = {};
  if (input.state !== "live") return marks;
  const { forecast, today } = input;
  const candidates = forecast.dailyDone
    .map((v, i) => ({ i, v }))
    .filter((c) => c.v > 0.03)
    .sort((a, b) => b.v - a.v);
  if (!candidates.length) return marks;

  const hasBreak = input.overdueCount > 0 || input.stuckCount > 0;
  let top = candidates[0]!;
  if (hasBreak) {
    marks[addDays(today, 0)] = { text: zh ? "破局" : "Break", color: "error" };
    const nextTop = candidates.find((c) => c.i !== 0) ?? top;
    if (nextTop.i !== 0) {
      marks[addDays(today, nextTop.i)] = { text: zh ? "天时" : "Fate", color: "primary" };
      top = nextTop;
    }
  } else {
    marks[addDays(today, top.i)] = { text: zh ? "天时" : "Fate", color: "primary" };
  }
  const second = candidates.find((c) => c.i !== top.i && !(hasBreak && c.i === 0));
  if (second) marks[addDays(today, second.i)] = { text: zh ? "宜冲" : "Push", color: "warn" };
  return marks;
}

export function foldersOf(nodes: AtlasNode[], lang: Lang): FolderStat[] {
  const map = new Map<
    string,
    { id: string | null; name: string; color: string | null; nodes: AtlasNode[]; overdue: number; waiting: number }
  >();
  for (const n of nodes) {
    const key = n.folderId ?? "__root__";
    if (!map.has(key))
      map.set(key, { id: n.folderId, name: n.folderName, color: n.folderColor, nodes: [], overdue: 0, waiting: 0 });
    const f = map.get(key)!;
    f.nodes.push(n);
    if (n.dueOffset !== null && n.dueOffset < 0) f.overdue++;
    if (n.status === "waiting") f.waiting++;
  }
  return [...map.values()]
    .map((f) => {
      const active = f.nodes.length;
      const avgScore = f.nodes.reduce((s, n) => s + n.score, 0) / Math.max(1, active);
      const energy = clamp(
        Math.round((avgScore / 130) * 68 + (1 - f.overdue / Math.max(1, active)) * 24 + Math.min(8, active)),
        4,
        100,
      );
      return {
        id: f.id,
        name: f.name,
        color: f.color,
        active,
        overdue: f.overdue,
        waiting: f.waiting,
        energy,
        share: Math.round((active / Math.max(1, nodes.length)) * 100),
      };
    })
    .sort((a, b) => b.energy - a.energy || b.active - a.active)
    .map((f) => ({ ...f, name: f.id === null ? (lang === "zh" ? "未归域" : "Unmapped") : f.name }));
}

/** 给 Agent 与后台的精简读数：概率保留原始精度，四舍五入只发生在展示层。 */
export function readingForAgent(a: Analysis): Record<string, unknown> {
  const brief = (n: AtlasNode | null) =>
    n
      ? {
          id: n.id,
          title: n.title,
          folder: n.folderName,
          due:
            n.dueOffset === null
              ? null
              : n.dueOffset === 0
                ? "today"
                : n.dueOffset < 0
                  ? `${-n.dueOffset}d overdue`
                  : `in ${n.dueOffset}d`,
          downstream: n.downstream,
          upstream: n.upstream,
          score: Math.round(n.score),
          actionable: n.actionable,
          blockedBy: n.blockedBy.map((id) => a.nodeById[id]?.title ?? id),
          badges: n.roles,
        }
      : null;
  return {
    date: a.today,
    state: a.state,
    omen: a.omen,
    weather: a.weatherLabel,
    weatherNote: a.weatherDesc,
    destiny: a.state === "live" ? a.destiny : null,
    pressure: a.pressure,
    counts: {
      active: a.activeCount,
      paused: a.pausedCount,
      overdue: a.overdueCount,
      dueToday: a.dueTodayCount,
      waiting: a.waitingCount,
      actionable: a.actionableCount,
      stuck: a.stuckCount,
      chains: a.chainCount,
    },
    hashes: { graph: a.graphHash, simulation: a.simHash, seed: a.seed },
    singularity: brief(a.bottleneck),
    singularityActionable: a.bottleneckActionable,
    unlockers: a.unlockers.map((n) => brief(n)),
    quickWin: brief(a.quickWin),
    spark: brief(a.spark),
    criticalPath: a.criticalPath.map((id) => {
      const n = a.nodeById[id];
      return n ? { id, title: n.title, due: n.dueOffset } : { id };
    }),
    cycles: a.cycleNodes.map((id) => ({ id, title: a.nodeById[id]?.title ?? id })),
    forecast: {
      runs: a.forecast.runs,
      horizonDays: a.forecast.horizon,
      clearProbability: a.forecast.clearProb,
      onTimeProbability: a.forecast.onTimeSample > 0 ? a.forecast.onTimeProb : null,
      onTimeSample: a.forecast.onTimeSample,
      overdueDigestProbability: a.forecast.overdueSample > 0 ? a.forecast.overdueClearProb : null,
      expectedRemaining: a.forecast.expectedRemaining,
      spread: a.forecast.spread,
      modeShare: a.forecast.convergence,
      bestDay: addDays(a.today, a.forecast.bestDayOffset),
      bestDayExpectedDone: a.forecast.bestDayCount,
      capacityPerDay: a.forecast.capacityPerDay,
      capacitySource: a.forecast.capacitySource,
      histogram: a.forecast.histogram
        .filter((b) => b.count > 0)
        .map((b) => ({ remaining: b.label, count: b.count, probability: b.prob })),
    },
    advice: a.advice.map((x) => ({ kind: x.kind, text: x.text, taskId: x.taskId })),
    folders: a.folders.map((f) => ({ name: f.name, active: f.active, energy: f.energy, overdue: f.overdue })),
    calendarMarks: a.marks,
    badges: Object.fromEntries(a.badgeEntries.map((b) => [b.node.id, b.badge.text])),
  };
}
