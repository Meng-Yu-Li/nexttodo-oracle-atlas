import type { Data, Status } from "@nexttodo/plugin";

export type BadgeColor = "primary" | "error" | "warn" | "neutral";
export type Role = "singularity" | "quick" | "critical" | "spark";
export type WeatherKey = "still" | "storm" | "cloud" | "flow" | "clear";
export type Lang = "zh" | "en";
/** 星盘整体状态：空盘、全部暂停、正常推演。 */
export type ChartState = "empty" | "paused-only" | "live";

export interface BadgeSpec {
  text: string;
  color: BadgeColor;
  place?: "title";
  rank: number;
}

export interface MarkSpec {
  text: string;
  color: BadgeColor;
}

export type Task = Data["tasks"][number];

export interface AtlasNode {
  id: string;
  task: Task;
  status: Status;
  title: string;
  folderId: string | null;
  folderName: string;
  folderColor: string | null;
  dueOffset: number | null;
  overdueDays: number;
  startOffset: number | null;
  urgency: number;
  downstream: number;
  upstream: number;
  score: number;
  roles: Role[];
  role: Role | null;
  badge: BadgeSpec | null;
  waitDays: number;
  paused: boolean;
  /** 现在就能开始做：状态为 ready、没有未完成前置、开始日期不晚于今天。 */
  actionable: boolean;
  /** 尚在水下的前置事项（未完成）。 */
  blockedBy: string[];
  /** 身处循环依赖，或前置全在循环里，星图无法给出可信路径。 */
  inCycle: boolean;
  /** 卡在暂停事项之后，永远不会被解锁。 */
  stuck: boolean;
}

export interface Edge {
  from: string;
  to: string;
}

export interface GraphResult {
  edges: Edge[];
  /** 直接前置（去重）。 */
  preds: Map<string, string[]>;
  /** 直接后继。 */
  succ: Map<string, string[]>;
  /** 拓扑序（循环内部的节点按紧迫度排在分量内）。 */
  order: string[];
  /** 最长未完成依赖链（不含循环内部节点）。 */
  chain: string[];
  /** 循环依赖涉及的事项。 */
  cycles: string[][];
  inCycle: Set<string>;
  /** 去掉自身之后的上下游可达事项数。 */
  counts: Map<string, { downstream: number; upstream: number }>;
}

export interface HistogramBucket {
  label: string;
  min: number;
  max: number;
  count: number;
  prob: number;
  mode: boolean;
}

export interface Forecast {
  runs: number;
  horizon: number;
  histogram: HistogramBucket[];
  expectedRemaining: number;
  /** 七天内清空可执行事项的概率。 */
  clearProb: number;
  /** 到期履约概率：截止日落在推演窗口内的事项，在各自截止日前完成的概率。 */
  onTimeProb: number;
  /** 到期履约概率的样本数（窗口内到期的事项数）；为 0 时该概率无意义。 */
  onTimeSample: number;
  /** 逾期消化概率：已逾期事项在七天内被完成的平均比例。 */
  overdueClearProb: number;
  /** 逾期事项样本数。 */
  overdueSample: number;
  /** 结果集中度：众数分组的概率（不是数值收敛度）。 */
  convergence: number;
  /** 剩余事项数的标准差，衡量预测的不确定性。 */
  spread: number;
  dailyDone: number[];
  bestDayOffset: number;
  bestDayCount: number;
  capacityPerDay: number;
  capacitySource: "history" | "weekday" | "default";
  seed: number;
}

export interface CompletionDay {
  day: string;
  weekday: string;
  count: number;
  today: boolean;
}

export interface FolderStat {
  id: string | null;
  name: string;
  color: string | null;
  active: number;
  overdue: number;
  waiting: number;
  energy: number;
  share: number;
}

export interface AdviceItem {
  kind: "do" | "avoid";
  role: Role | "account" | "flow";
  text: string;
  taskId: string | null;
}

export interface Bounds {
  total: number;
  recent7: number;
  prev7: number;
  momentum: number;
}

export interface Analysis {
  lang: Lang;
  today: string;
  state: ChartState;
  /** 依赖结构指纹：只随图变化。 */
  graphHash: number;
  /** 推演输入指纹：随图、截止日、更新时间变化。 */
  simHash: number;
  /** 随机种子：由 simHash 与日期决定。 */
  seed: number;
  activeCount: number;
  pausedCount: number;
  actionableCount: number;
  doneCount: number;
  overdueCount: number;
  dueTodayCount: number;
  dueSoonCount: number;
  waitingCount: number;
  stuckCount: number;
  chainCount: number;
  nodes: AtlasNode[];
  nodeById: Record<string, AtlasNode>;
  edges: Edge[];
  criticalPath: string[];
  cycleNodes: string[];
  bottleneck: AtlasNode | null;
  /** 奇点是否现在就能开工。 */
  bottleneckActionable: boolean;
  /** 当奇点不可执行时，能立刻推进、从而尽早解锁它的前置事项。 */
  unlockers: AtlasNode[];
  quickWin: AtlasNode | null;
  spark: AtlasNode | null;
  badges: Record<string, BadgeSpec>;
  badgeEntries: { node: AtlasNode; badge: BadgeSpec }[];
  marks: Record<string, MarkSpec>;
  forecast: Forecast;
  pressure: number;
  destiny: number;
  bounds: Bounds;
  weather: WeatherKey;
  weatherLabel: string;
  weatherDesc: string;
  omen: string;
  advice: AdviceItem[];
  folders: FolderStat[];
  completionDays: CompletionDay[];
  sparklineMax: number;
}