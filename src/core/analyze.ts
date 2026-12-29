import type { Data, Status } from "@nexttodo/plugin";
import { addDays, dayOfValue, diffDays, hashString, localDay, weekdayIndex, weekdayName } from "./dates";
import { buildGraph } from "./graph";
import type { GraphResult } from "./types";
import { capacityModel, simulate } from "./forecast";
import { destinyOf, gravityOf, momentumOf, pressureOf, urgencyOf, weatherOf } from "./scoring";
import {
  ROLE_TABLE,
  WEATHER_TABLE,
  adviceFor,
  foldersOf,
  marksFor,
  omenFor,
  roleBadge,
  readingForAgent,
} from "./reading";
import type {
  AdviceItem,
  Analysis,
  AtlasNode,
  BadgeSpec,
  Bounds,
  ChartState,
  Edge,
  Forecast,
  Lang,
  Role,
} from "./types";

export { readingForAgent };

let lastSimulation: { key: string; result: ReturnType<typeof simulate>["forecast"] } | undefined;
const RUNS = 3000;
const HORIZON = 7;
const HISTORY_WINDOW = 28;

const ALL_ROLES: Role[] = ["singularity", "quick", "critical", "spark"];

function startOffsetOf(start: string | null | undefined, today: string): number | null {
  if (!start) return null;
  return diffDays(start, today);
}

export function analyze(data: Data, lang: Lang, now = new Date()): Analysis {
  const today = localDay(now);

  const zh = lang === "zh";
  const folderById = new Map(data.folders.map((f) => [f.id, f]));

  // 子文件夹继承父级的归档状态。每个文件夹只沿父链检查一次。
  const archived = new Map<string, boolean>();
  function isArchived(id: string | null): boolean {
    const path = new Set<string>();
    let hidden = false;
    while (id && !path.has(id)) {
      if (archived.has(id)) {
        hidden = archived.get(id)!;
        break;
      }
      path.add(id);
      const folder = folderById.get(id);
      if (!folder) break;
      if (folder.archived_at != null) {
        hidden = true;
        break;
      }
      id = folder.parent_id;
    }
    for (const key of path) archived.set(key, hidden);
    return hidden;
  }
  const visible = data.tasks.filter((task) => !isArchived(task.folder_id));
  const activeTasks = visible.filter((t) => ["ready", "waiting", "paused"].includes(t.status));
  const doneCount = visible.filter((t) => t.status === "done").length;
  const time = [now.getHours(), now.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");

  // 先把“只看日期与标签”的紧迫度算出来，供拓扑排序做权重；依赖结构随后补上。
  const baseUrgency = new Map<string, number>();
  for (const task of activeTasks) {
    const dueOffset = task.due ? diffDays(task.due.date, today) : null;
    const tags = task.tags ?? [];
    const urgentTag = tags.some((tag) => /(^|\b)(急|加急|urgent|p0|today)/i.test(tag));
    const ageDays = Number.isFinite(task.created_at)
      ? Math.max(0, diffDays(today, localDay(new Date(task.created_at))))
      : 0;
    baseUrgency.set(
      task.id,
      urgencyOf(dueOffset, ageDays, urgentTag, task.status === "waiting", task.status === "paused"),
    );
  }
  const graph: GraphResult = buildGraph(
    activeTasks.map((t) => ({ id: t.id, urgency: baseUrgency.get(t.id) ?? 0, score: baseUrgency.get(t.id) ?? 0 })),
    data.dependencies,
  );

  // ---- 1. 星尘：日期、标签与年龄决定紧迫度 ----
  interface Draft {
    task: Data["tasks"][number];
    status: Status;
    dueOffset: number | null;
    overdueDays: number;
    urgency: number;
    score: number;
    downstream: number;
    upstream: number;
    blockedBy: string[];
    paused: boolean;
    stuck: boolean;
    inCycle: boolean;
    actionable: boolean;
    startOffset: number | null;
  }

  const drafts: Draft[] = activeTasks.map((task) => {
    const dueOffset = task.due ? diffDays(task.due.date, today) : null;
    const overdueDays = dueOffset !== null && dueOffset < 0 ? -dueOffset : 0;
    const paused = task.status === "paused";
    const counts = graph.counts.get(task.id) ?? { downstream: 0, upstream: 0 };
    return {
      task,
      status: task.status,
      dueOffset,
      overdueDays,
      urgency: baseUrgency.get(task.id) ?? 0,
      score: 0,
      downstream: counts.downstream,
      upstream: counts.upstream,
      blockedBy: graph.preds.get(task.id) ?? [],
      paused,
      stuck: false,
      inCycle: graph.inCycle.has(task.id),
      actionable: false,
      startOffset: startOffsetOf(task.start, today),
    };
  });

  const draftById = new Map(drafts.map((d) => [d.task.id, d]));

  // 暂停事项本身不参与执行，但仍会阻塞下游：下游一律标记为“卡住”。
  const blocked = new Set<string>();
  const queue = drafts.filter((d) => d.paused).map((d) => d.task.id);
  for (let i = 0; i < queue.length; i++) {
    for (const child of graph.succ.get(queue[i]!) ?? []) {
      if (blocked.has(child)) continue;
      blocked.add(child);
      queue.push(child);
    }
  }
  for (const d of drafts) {
    d.stuck = !d.paused && blocked.has(d.task.id);
    const laterToday = d.task.start === today && (d.task.start_time ?? "") > time;
    d.actionable = d.status === "ready" && !d.blockedBy.length && (d.startOffset ?? 0) <= 0 && !laterToday;
  }

  const onCritical = new Set(graph.chain);
  for (const d of drafts) {
    d.score = d.urgency + d.downstream * 11 + (onCritical.has(d.task.id) ? 6 : 0) + (d.status === "waiting" ? -4 : 0);
  }

  const workable = drafts.filter((d) => !d.paused && !d.stuck);
  const actionableDrafts = workable.filter((d) => d.actionable);

  // ---- 2. 角色：奇点只按引力选，但会说明它是否现在就能开工 ----
  const byGravity = [...workable].sort(
    (a, b) => gravityOf(b, onCritical.has(b.task.id)) - gravityOf(a, onCritical.has(a.task.id)),
  );
  const singularDraft = byGravity[0] ?? null;
  const singularId = singularDraft?.task.id ?? null;

  const unlockerDrafts = (() => {
    if (!singularDraft || singularDraft.actionable) return [] as Draft[];
    const ancestors = new Set<string>();
    const stack = [...singularDraft.blockedBy];
    while (stack.length) {
      const id = stack.pop()!;
      if (ancestors.has(id)) continue;
      ancestors.add(id);
      const parent = draftById.get(id);
      if (parent) for (const p of parent.blockedBy) stack.push(p);
    }
    return actionableDrafts
      .filter((d) => ancestors.has(d.task.id))
      .sort((a, b) => gravityOf(b, onCritical.has(b.task.id)) - gravityOf(a, onCritical.has(a.task.id)))
      .slice(0, 3);
  })();

  const quickDraft = (() => {
    const pool = actionableDrafts.filter((d) => d.task.id !== singularId && d.task.id !== unlockerDrafts[0]?.task.id);
    return pool.filter((d) => d.downstream === 0).sort((a, b) => b.score - a.score)[0] ?? null;
  })();
  const quickId = quickDraft?.task.id ?? null;

  const sparkDraft = (() => {
    const pool = actionableDrafts.filter((d) => d.task.id !== singularId && d.task.id !== quickId && d.downstream >= 2);
    return pool.sort((a, b) => b.downstream * 12 + b.urgency - (a.downstream * 12 + a.urgency))[0] ?? null;
  })();
  const sparkId = sparkDraft?.task.id ?? null;

  // ---- 3. 星体 ----
  const nodes: AtlasNode[] = [...drafts]
    .sort((a, b) => b.score - a.score)
    .map((d, idx) => {
      const roles: Role[] = [];
      if (d.task.id === singularId) roles.push("singularity");
      if (d.task.id === quickId) roles.push("quick");
      if (onCritical.has(d.task.id)) roles.push("critical");
      if (d.task.id === sparkId) roles.push("spark");
      const sorted = ALL_ROLES.filter((r) => roles.includes(r));
      const folder = d.task.folder_id ? (folderById.get(d.task.folder_id) ?? null) : null;
      return {
        id: d.task.id,
        task: d.task,
        status: d.status,
        title: d.task.title,
        folderId: d.task.folder_id ?? null,
        folderName: folder?.name ?? (zh ? "未归域" : "Unmapped"),
        folderColor: folder?.color ?? null,
        dueOffset: d.dueOffset,
        overdueDays: d.overdueDays,
        startOffset: d.startOffset,
        urgency: d.urgency,
        downstream: d.downstream,
        upstream: d.upstream,
        score: d.score,
        roles: sorted,
        role: sorted[0] ?? null,
        badge: null,
        waitDays: Math.max(0, idx),
        paused: d.paused,
        actionable: d.actionable,
        blockedBy: d.blockedBy,
        inCycle: d.inCycle,
        stuck: d.stuck,
      };
    });
  const nodeById: Record<string, AtlasNode> = {};
  for (const n of nodes) nodeById[n.id] = n;

  // 每个事项最多一个徽章，总数封顶 6 个，避免星图被标记淹没
  let badgeCount = 0;
  for (const n of nodes) {
    if (badgeCount >= 6) break;
    if (!n.role || n.paused || n.stuck) continue;
    n.badge = roleBadge(n.role, lang);
    badgeCount++;
  }
  const badgeEntries = nodes.filter((n) => n.badge).map((n) => ({ node: n, badge: n.badge as BadgeSpec }));
  const badges: Record<string, BadgeSpec> = {};
  for (const entry of badgeEntries) badges[entry.node.id] = entry.badge;

  // ---- 4. 节律：28 天完成记录 ----
  const dayCounts = new Map<string, number>();
  for (let i = 0; i < HISTORY_WINDOW; i++) dayCounts.set(addDays(today, -i), 0);
  const excluded = new Set(data.tasks.filter((t) => isArchived(t.folder_id)).map((t) => t.id));
  const seenCompletions = new Set<string>();
  for (const c of data.completions ?? []) {
    seenCompletions.add(c.task_id);
    if (c.deleted || excluded.has(c.task_id)) continue;
    const day = dayOfValue(c.done);
    if (day && dayCounts.has(day)) dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
  }
  for (const t of visible) {
    if (t.status !== "done" || t.dropped || !t.done_at || seenCompletions.has(t.id)) continue;
    const day = dayOfValue(t.done_at);
    if (day && dayCounts.has(day)) dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
  }
  const series: number[] = [];
  const seriesWeekday: number[] = [];
  for (let i = HISTORY_WINDOW - 1; i >= 0; i--) {
    const day = addDays(today, -i);
    series.push(dayCounts.get(day) ?? 0);
    seriesWeekday.push(weekdayIndex(day));
  }
  const recent7 = series.slice(-7).reduce((s, v) => s + v, 0);
  const prev7 = series.slice(-14, -7).reduce((s, v) => s + v, 0);
  const momentum = momentumOf(recent7, prev7);
  const bounds: Bounds = { total: recent7 + prev7, recent7, prev7, momentum };

  const completionDays = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(today, i - 6);
    return { day, weekday: weekdayName(day, lang, true), count: dayCounts.get(day) ?? 0, today: i === 6 };
  });
  const sparklineMax = Math.max(1, ...completionDays.map((d) => d.count));

  // ---- 5. 三千未来：蒙特卡洛 ----
  const overdueCount = nodes.filter((n) => !n.paused && n.dueOffset !== null && n.dueOffset < 0).length;
  const dueTodayCount = nodes.filter((n) => !n.paused && n.dueOffset === 0).length;
  const dueSoonCount = nodes.filter(
    (n) => !n.paused && n.dueOffset !== null && n.dueOffset > 0 && n.dueOffset <= 3,
  ).length;
  const waitingCount = nodes.filter((n) => n.status === "waiting").length;
  const pausedCount = nodes.filter((n) => n.paused).length;
  const stuckNodes = nodes.filter((n) => n.stuck);
  const actionableCount = nodes.filter((n) => n.actionable).length;

  const state: ChartState = nodes.length === 0 ? "empty" : pausedCount === nodes.length ? "paused-only" : "live";

  const capacity = capacityModel(series, seriesWeekday);
  const weekdayOfDay = Array.from({ length: HORIZON }, (_, i) => weekdayIndex(addDays(today, i)));

  const simIds = new Set(workable.map((d) => d.task.id));
  const simPreds = new Map<string, string[]>();
  const simSucc = new Map<string, string[]>();
  for (const id of simIds) {
    simPreds.set(
      id,
      (graph.preds.get(id) ?? []).filter((p) => simIds.has(p)),
    );
    simSucc.set(
      id,
      (graph.succ.get(id) ?? []).filter((s) => simIds.has(s)),
    );
  }

  const doomedDue = stuckNodes.filter((n) => n.dueOffset !== null && n.dueOffset >= 0 && n.dueOffset < HORIZON).length;
  const doomedOverdue = stuckNodes.filter((n) => n.dueOffset !== null && n.dueOffset < 0).length;

  const simHash = hashString(
    [
      today,
      ...nodes
        .map((n) => `${n.id}:${n.task.updated_at ?? 0}:${n.dueOffset ?? "-"}:${n.startOffset ?? "-"}:${n.status}`)
        .sort(),
      ...graph.edges.map((e) => `${e.from}>${e.to}`).sort(),
      doneCount,
      ...series,
    ].join("|"),
  );
  const graphHash = hashString(
    [...nodes.map((n) => n.id).sort(), ...graph.edges.map((e) => `${e.from}>${e.to}`).sort()].join("|"),
  );
  const seed = (simHash ^ hashString(today)) >>> 0 || 1;

  // 页面和后台各自仅保留最近一次推演，重新读数据时仍按最新标题、语言和设置生成显示。
  const forecastKey = JSON.stringify([simHash, ...workable.map((d) => [d.task.id, d.score])]);
  const simForecast =
    lastSimulation?.key === forecastKey
      ? lastSimulation.result
      : simulate({
          nodes: workable.map((d) => ({
            id: d.task.id,
            dueOffset: d.dueOffset,
            startOffset: d.startOffset ?? 0,
            score: d.score,
            paused: d.paused,
          })),
          preds: simPreds,
          succ: simSucc,
          capacity,
          seed,
          runs: RUNS,
          horizon: HORIZON,
          weekdayOfDay,
          doomedDue,
          doomedOverdue,
        }).forecast;
  lastSimulation = { key: forecastKey, result: simForecast };
  const forecast: Forecast = { ...simForecast, capacityPerDay: capacity.perDay, capacitySource: capacity.source, seed };

  // ---- 6. 天象 ----
  const bottleneck = singularId ? (nodeById[singularId] ?? null) : null;
  const bottleneckActionable = bottleneck ? bottleneck.actionable : false;
  const unlockers = unlockerDrafts.map((d) => nodeById[d.task.id]).filter((n): n is AtlasNode => Boolean(n));
  const quickWin = quickId ? (nodeById[quickId] ?? null) : null;
  const spark = sparkId ? (nodeById[sparkId] ?? null) : null;
  const live = state === "live";

  const pressure = pressureOf({
    live,
    overdue: overdueCount,
    dueToday: dueTodayCount,
    dueSoon: dueSoonCount,
    waiting: waitingCount,
    stuck: stuckNodes.length,
    active: nodes.filter((n) => !n.paused).length,
    clearProb: forecast.clearProb,
    onTimeProb: forecast.onTimeProb,
    onTimeSample: forecast.onTimeSample,
    bottleneckDownstream: bottleneck?.downstream ?? 0,
  });
  const destiny = destinyOf(live, momentum, pressure, forecast.clearProb, forecast.onTimeProb, forecast.onTimeSample);
  const weather = weatherOf({
    live,
    pressure,
    momentum,
    overdue: overdueCount,
    dueToday: dueTodayCount,
    stuck: stuckNodes.length,
  });
  const weatherLabel = WEATHER_TABLE[weather]![zh ? "zh" : "en"][0];
  const weatherDesc = WEATHER_TABLE[weather]![zh ? "zh" : "en"][1];

  const readingInput = {
    lang,
    today,
    state,
    nodes,
    nodeById,
    bottleneck,
    bottleneckActionable,
    unlockers,
    quickWin,
    spark,
    criticalPath: graph.chain,
    forecast,
    pressure,
    momentum,
    overdueCount,
    dueTodayCount,
    waitingCount,
    stuckCount: stuckNodes.length,
    stuckNodes,
    cycleNodes: [...new Set(graph.cycles.flat())],
    seed,
    folders: [],
  };

  const omen = omenFor(readingInput);
  const advice: AdviceItem[] = adviceFor(readingInput);
  const marks = marksFor(readingInput);
  const folders = foldersOf(nodes, lang);

  return {
    lang,
    today,
    state,
    graphHash,
    simHash,
    seed,
    activeCount: nodes.length,
    pausedCount,
    actionableCount,
    doneCount,
    overdueCount,
    dueTodayCount,
    dueSoonCount,
    waitingCount,
    stuckCount: stuckNodes.length,
    chainCount: graph.edges.length,
    nodes,
    nodeById,
    edges: graph.edges as Edge[],
    criticalPath: graph.chain,
    cycleNodes: [...new Set(graph.cycles.flat())],
    bottleneck,
    bottleneckActionable,
    unlockers,
    quickWin,
    spark,
    badges,
    badgeEntries,
    marks,
    forecast,
    pressure,
    destiny,
    bounds,
    weather,
    weatherLabel,
    weatherDesc,
    omen,
    advice,
    folders,
    completionDays,
    sparklineMax,
  };
}

/** 角色表对外暴露，便于侧边栏与卡片复用同一套文案。 */
export const roleLabels = ROLE_TABLE;
