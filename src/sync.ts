import { reconcileSurfaces } from "./surfaces";
import type { Analysis } from "./core";
import type { OracleConfig } from "./config";
import type { Badge, Mark } from "@nexttodo/plugin";
import { addDays, analyze, localDay, type BadgeSpec, type Lang, type MarkSpec } from "./core";
import { APP_VERSION, STORE_CONFIG, STORE_SWEEP, normalizeConfig } from "./config";

/* ───────────────────────── 存储键与常量 ───────────────────────── */

export { STORE_CONFIG };

/**
 * NextTodo 每个插件每分钟硬上限 60 次写入。页面与后台是两个实例、各记一份预算，
 * 所以单实例软上限取 24：两个实例同时跑满也只会到 48，仍给宿主留出余量。
 */
const SOFT_WRITE_LIMIT = 24;
const WRITE_WINDOW_MS = 60_000;
const MAX_BATCH = 1_000;

export type SyncPhase = "idle" | "syncing" | "synced" | "pending" | "error";
export type SyncReason = "rate_limit" | "budget" | "temporary" | "forbidden" | "invalid" | "unsupported" | "failed";

export interface SyncStatus {
  phase: SyncPhase;
  /** 已确认写进 NextTodo 的事项星标数。 */
  badges: number;
  /** 已确认写进日历的标记天数。 */
  marks: number;
  /** 目标事项星标总数。 */
  badgeTotal: number;
  /** 目标日历标记天数。 */
  markTotal: number;
  /** 期望与实际之间还差多少项（缺的 + 多的 + 要改的）。 */
  pending: number;
  retryAt: number | null;
  reason: SyncReason | null;
  updatedAt: number;
}

/* ───────────────────────── 写入预算（本实例） ───────────────────────── */

const writeTimes: number[] = [];

/** 仅测试用：把写入预算清空，模拟"已经等过一分钟"。 */
export function __resetWriteBudget() {
  writeTimes.length = 0;
}

function pruneWrites(now: number) {
  while (writeTimes.length && now - writeTimes[0]! >= WRITE_WINDOW_MS) writeTimes.shift();
}

/** 包一层：记录本实例实际发生过的写入，用来在撞到宿主硬上限前先自己缓一缓。 */
export async function trackedWrite<T>(run: () => Promise<T>): Promise<T> {
  const out = await run();
  const now = Date.now();
  writeTimes.push(now);
  pruneWrites(now);
  return out;
}

export function trackedStorageSet(key: string, value: Parameters<typeof nt.storage.set>[1]) {
  return trackedWrite(() => nt.storage.set(key, value));
}

class BudgetError extends Error {
  constructor(readonly waitMs: number) {
    super("write budget");
  }
}

function ensureBudget() {
  const now = Date.now();
  pruneWrites(now);
  if (writeTimes.length < SOFT_WRITE_LIMIT) return;
  const oldest = writeTimes[0]!;
  throw new BudgetError(Math.max(1_000, oldest + WRITE_WINDOW_MS - now + 300));
}

class SyncFailure extends Error {
  constructor(
    readonly reason: SyncReason,
    readonly retry: boolean,
    message: string,
    readonly waitMs: number | null = null,
  ) {
    super(message);
  }
}

function currentLang(): Lang {
  return nt.context.language === "en" ? "en" : "zh";
}

/** 写回星标用的语言：账号级 syncLang 优先，没设置时才跟随本机语言。 */
function badgeLang(raw: unknown): Lang {
  const configured = normalizeConfig(raw).syncLang;
  if (configured) return configured;
  return currentLang();
}

function chunks<T>(entries: [string, T][], size: number): [string, T][][] {
  const out: [string, T][][] = [];
  for (let i = 0; i < entries.length; i += size) out.push(entries.slice(i, i + size));
  return out;
}

function stableBadge(badge: BadgeSpec): BadgeSpec {
  const out: BadgeSpec = { text: badge.text, color: badge.color, rank: badge.rank };
  if (badge.place) out.place = badge.place;
  return out;
}

function stableMark(mark: MarkSpec): MarkSpec {
  return { text: mark.text, color: mark.color };
}

/* ───────────────────────── 与 NextTodo 实际状态对账 ───────────────────────── */

interface Snapshot {
  desiredBadges: Record<string, BadgeSpec>;
  desiredMarks: Record<string, MarkSpec>;
  actualBadges: { task: string; badge: Badge }[];
  actualMarks: { day: string; mark: Mark }[];
  knownTaskIds: Set<string>;
  config: OracleConfig;
  analysis: Analysis | null;
  syncOn: boolean;
  today: string;
}

/** 是否已经做过一次全量扫描（首次运行、版本变化、关闭同步时需要）。 */
let sweptVersion: string | null = null;
let lastEnabled: boolean | undefined;
async function listMarks(today: string, enabled = true) {
  // 常规只读今天前后各 7 天：覆盖面够用，读请求也小一个数量级。
  // 首次运行、插件版本变化或关闭同步时做一次 ±3650 天全扫，找回历史残留（读不占写入额度）。
  const wide = (!enabled && lastEnabled !== false) || sweptVersion !== APP_VERSION;
  if (!wide) return nt.marks.list(addDays(today, -7), addDays(today, 7));
  return nt.marks.list(addDays(today, -3_650), addDays(today, 3_650));
}

function sameBadge(actual: Badge, desired: BadgeSpec): boolean {
  return (
    actual.text === desired.text &&
    actual.color === desired.color &&
    (actual.place ?? undefined) === (desired.place ?? undefined) &&
    // rank 决定同一事项上多个星标的先后，漏比会导致顺序变了却认为"已一致"
    (actual.rank ?? undefined) === (desired.rank ?? undefined)
  );
}

function sameMark(actual: Mark, desired: MarkSpec): boolean {
  return actual.text === desired.text && actual.color === desired.color;
}

async function readSnapshot(): Promise<Snapshot> {
  const now = new Date();
  const today = localDay(now);
  if (sweptVersion === null) {
    try {
      const stored = await nt.storage.get(STORE_SWEEP);
      sweptVersion = typeof stored === "string" ? stored : "";
    } catch {
      sweptVersion = "";
    }
  }
  const rawConfig = await nt.storage.get(STORE_CONFIG);
  const config = normalizeConfig(rawConfig);
  const syncOn = config.sync;
  const [data, actualBadges, actualMarks] = await Promise.all([nt.data(), nt.badges.list(), listMarks(today, syncOn)]);
  const desiredBadges: Record<string, BadgeSpec> = {};
  const desiredMarks: Record<string, MarkSpec> = {};
  const needsSummary = (config.sidebar && !!nt.sidebar) || (config.cards && !!nt.cards);
  const analysis = syncOn || needsSummary ? analyze(data, badgeLang(rawConfig), now) : null;
  if (syncOn && analysis) {
    for (const [id, badge] of Object.entries(analysis.badges)) desiredBadges[id] = stableBadge(badge);
    for (const [day, mark] of Object.entries(analysis.marks)) desiredMarks[day] = stableMark(mark);
  }
  const snap: Snapshot = {
    config,
    analysis,
    desiredBadges,
    desiredMarks,
    actualBadges: actualBadges.map((item) => ({ task: String(item.task), badge: item.badge })),
    actualMarks: actualMarks.map((item) => ({ day: item.day, mark: item.mark })),
    knownTaskIds: new Set((data.tasks ?? []).map((task) => String(task.id))),
    syncOn,
    today,
  };
  lastSnapshot = snap;
  return snap;
}

/** 最近一次推演结果。写入失败后重新测量时复用它，避免再跑一遍完整推演。 */
let lastSnapshot: Snapshot | null = null;

function badgeDiff(snap: Snapshot): Record<string, BadgeSpec | null> {
  const ops: Record<string, BadgeSpec | null> = {};
  const actual = new Map(snap.actualBadges.map((item) => [item.task, item.badge]));
  for (const [id, badge] of Object.entries(snap.desiredBadges)) {
    const have = actual.get(id);
    if (!have || !sameBadge(have, badge)) ops[id] = badge;
  }
  for (const item of snap.actualBadges) {
    if (item.task in snap.desiredBadges) continue;
    // 关掉同步时全清；开着时只清读得到的事项，读不到（隐藏/受限）的事项不擅自动。
    if (!snap.syncOn || snap.knownTaskIds.has(item.task)) ops[item.task] = null;
  }
  return ops;
}

function markDiff(snap: Snapshot): Record<string, MarkSpec | null> {
  const ops: Record<string, MarkSpec | null> = {};
  const actual = new Map(snap.actualMarks.map((item) => [item.day, item.mark]));
  for (const [day, mark] of Object.entries(snap.desiredMarks)) {
    const have = actual.get(day);
    if (!have || !sameMark(have, mark)) ops[day] = mark;
  }
  for (const item of snap.actualMarks) {
    if (!(item.day in snap.desiredMarks)) ops[item.day] = null;
  }
  return ops;
}

function measure(snap: Snapshot) {
  const badgeOps = badgeDiff(snap);
  const markOps = markDiff(snap);
  const badgeTotal = Object.keys(snap.desiredBadges).length;
  const markTotal = Object.keys(snap.desiredMarks).length;
  let badges = 0;
  for (const id of Object.keys(snap.desiredBadges)) if (!(id in badgeOps)) badges++;
  let marks = 0;
  for (const day of Object.keys(snap.desiredMarks)) if (!(day in markOps)) marks++;
  return { badges, marks, badgeTotal, markTotal, pending: Object.keys(badgeOps).length + Object.keys(markOps).length };
}

async function reconcileSignals(): Promise<{ badges: number; marks: number; badgeTotal: number; markTotal: number }> {
  const generation = epoch;
  const snap = await readSnapshot();
  const write = async (op: () => Promise<void>) => {
    if (generation !== epoch) return;
    ensureBudget();
    await trackedWrite(op);
  };
  const badgeOps = badgeDiff(snap);
  const markOps = markDiff(snap);

  for (const part of chunks(Object.entries(badgeOps), MAX_BATCH)) {
    await write(() => nt.badges.set(Object.fromEntries(part)));
  }
  for (const part of chunks(Object.entries(markOps), MAX_BATCH)) {
    await write(() => nt.marks.set(Object.fromEntries(part)));
  }
  await reconcileSurfaces(snap.analysis, snap.config, write);
  if (generation === epoch) lastEnabled = snap.syncOn;
  // 这一轮做的是全量窗口（首次/版本变化/关闭同步），记下来，之后只扫 ±7 天。
  if (generation === epoch && sweptVersion !== APP_VERSION) {
    try {
      ensureBudget();
      await trackedStorageSet(STORE_SWEEP, APP_VERSION);
      sweptVersion = APP_VERSION;
    } catch {
      /* 记不住就下次再全扫一遍，不影响本次写入 */
    }
  }
  return {
    badges: Object.keys(snap.desiredBadges).length,
    marks: Object.keys(snap.desiredMarks).length,
    badgeTotal: Object.keys(snap.desiredBadges).length,
    markTotal: Object.keys(snap.desiredMarks).length,
  };
}

/* ───────────────────────── 调度：单飞、防抖、退避 ───────────────────────── */

let status: SyncStatus = {
  phase: "idle",
  badges: 0,
  marks: 0,
  badgeTotal: 0,
  markTotal: 0,
  pending: 0,
  retryAt: null,
  reason: null,
  updatedAt: Date.now(),
};
const listeners = new Set<(value: SyncStatus) => void>();

function emit(patch: Partial<SyncStatus>) {
  status = { ...status, ...patch, updatedAt: Date.now() };
  for (const listener of listeners) {
    try {
      listener(status);
    } catch {
      /* listener errors must not break sync */
    }
  }
}

export function getSyncStatus(): SyncStatus {
  return status;
}

export function onSyncStatus(listener: (value: SyncStatus) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let beforeSyncHook: (() => Promise<void>) | null = null;

/** 每次对账之前先跑（页面用它把还没存好的 oa.config 落盘，保证开关状态先生效再清/写）。 */
export function setBeforeSyncHook(hook: (() => Promise<void>) | null) {
  beforeSyncHook = hook;
}

let running = false;
let runPromise: Promise<void> | null = null;
let dirty = false;
let retryAt = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let debounceTimer: ReturnType<typeof setTimeout> | undefined;
let failures = 0;
/** 代数：stopTimers 之后，在途循环即使回来也不许再写。 */
let epoch = 0;

function classify(
  err: unknown,
  attempt: number,
): { reason: SyncReason; retry: boolean; delay: number; message: string } {
  if (err instanceof BudgetError) {
    return { reason: "budget", retry: true, delay: err.waitMs, message: err.message };
  }
  if (err instanceof SyncFailure) {
    return { reason: err.reason, retry: err.retry, delay: err.waitMs ?? 5_000, message: err.message };
  }
  const code = err && typeof err === "object" && "code" in err ? String((err as { code?: unknown }).code ?? "") : "";
  const message = err instanceof Error ? err.message : String(err);
  const jitter = Math.floor(Math.random() * 4_000);
  if (code === "too_fast") {
    // 首次等约 61–65 秒让宿主 60 秒窗口滑过去；连续限流再把间隔拉长，最长 5 分钟。
    const base = attempt === 0 ? 61_000 : Math.min(300_000, 120_000 * 2 ** Math.min(4, attempt - 1));
    return { reason: "rate_limit", retry: true, delay: base + jitter, message };
  }
  if (code === "forbidden") return { reason: "forbidden", retry: false, delay: 0, message };
  if (code === "invalid") return { reason: "invalid", retry: false, delay: 0, message };
  if (code === "unsupported") return { reason: "unsupported", retry: false, delay: 0, message };
  const delay = Math.min(60_000, 5_000 * 2 ** Math.min(4, attempt));
  return { reason: code === "failed" ? "temporary" : "failed", retry: true, delay, message };
}

function scheduleRetry(delay: number) {
  const target = Date.now() + Math.max(100, delay);
  retryAt = target;
  if (retryTimer !== undefined) clearTimeout(retryTimer);
  retryTimer = setTimeout(
    () => {
      retryTimer = undefined;
      retryAt = 0;
      if (dirty) void requestSync();
    },
    Math.max(100, delay),
  );
}

/**
 * 失败后重新测量：复用上一次推演出的目标集合，只重新读一遍实际的星标与标记。
 * 不做第二次完整推演，也不会因为再次读数据失败而把真实状态说错。
 */
async function refreshMeasured() {
  const snap = lastSnapshot;
  if (!snap) {
    try {
      return measure(await readSnapshot());
    } catch {
      return null;
    }
  }
  try {
    const [actualBadges, actualMarks] = await Promise.all([
      nt.badges.list(),
      nt.marks.list(addDays(snap.today, -3_650), addDays(snap.today, 3_650)),
    ]);
    const fresh: Snapshot = {
      ...snap,
      actualBadges: actualBadges.map((item) => ({ task: String(item.task), badge: item.badge })),
      actualMarks: actualMarks.map((item) => ({ day: item.day, mark: item.mark })),
    };
    lastSnapshot = fresh;
    return measure(fresh);
  } catch {
    return measure(snap);
  }
}

let measuring = false;

/** 退避等待期间有新动作时，把“已写入 x/y、还差 n 项”刷新成当前真实值（只读，不占写入额度）。 */
async function refreshPendingStatus() {
  if (measuring || status.phase !== "pending") return;
  measuring = true;
  try {
    const measured = await refreshMeasured();
    if (measured && status.phase === "pending") emit(measured);
  } finally {
    measuring = false;
  }
}

function startRun(): Promise<void> {
  running = true;
  const mine = epoch;
  runPromise = (async () => {
    emit({ phase: "syncing", retryAt: null, reason: null });
    try {
      while (dirty && Date.now() >= retryAt && mine === epoch) {
        dirty = false;
        try {
          if (beforeSyncHook) await beforeSyncHook();
          if (mine !== epoch) return;
          const out = await reconcileSignals();
          if (mine !== epoch) return;
          failures = 0;
          retryAt = 0;
          emit({ phase: "synced", ...out, pending: 0, retryAt: null, reason: null });
        } catch (err) {
          if (mine !== epoch) return;
          const info = classify(err, failures);
          failures++;
          const measured = await refreshMeasured();
          if (mine !== epoch) return;
          if (info.retry) {
            dirty = true;
            scheduleRetry(info.delay);
            emit({
              phase: "pending",
              ...(measured ?? {}),
              retryAt,
              reason: info.reason,
            });
          } else {
            dirty = false;
            retryAt = 0;
            emit({
              phase: "error",
              ...(measured ?? {}),
              retryAt: null,
              reason: info.reason,
            });
          }
          break;
        }
      }
    } finally {
      running = false;
      runPromise = null;
    }
  })();
  return runPromise;
}

/**
 * 立刻请求一次对账；若正在退避或正在跑，会先记下“还要再同步”并很快返回，由队列/定时器接手。
 * bypassBackoff：用户刚切换同步开关等需要立即生效的场景，跳过等待中的退避马上试一次。
 */
export function requestSync(bypassBackoff = false): Promise<void> {
  dirty = true;
  if (running) return runPromise ?? Promise.resolve();
  if (bypassBackoff) {
    retryAt = 0;
    if (retryTimer !== undefined) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  }
  if (Date.now() < retryAt) {
    void refreshPendingStatus();
    return Promise.resolve();
  }
  return startRun();
}

/** 合并短时间内的多次触发（数据事件、changed 事件）。 */
export function requestSyncSoon(delay = 350) {
  if (debounceTimer !== undefined) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = undefined;
    void requestSync();
  }, delay);
}

/** 停掉定时器，并让正在飞的那一轮作废（页面隐藏/销毁时调用，避免回来又把标记写回去）。 */
export function stopTimers() {
  epoch++;
  if (debounceTimer !== undefined) clearTimeout(debounceTimer);
  if (retryTimer !== undefined) clearTimeout(retryTimer);
  debounceTimer = undefined;
  retryTimer = undefined;
  retryAt = 0;
  dirty = false;
}

/** 后台常驻：启动时、回前台、联网以及低频兜底（默认每 60 秒）都对一次账。 */
export function startBackgroundSync(intervalMs = 60_000): () => void {
  const tick = () => {
    void requestSync();
  };
  const timer = setInterval(tick, intervalMs);
  const onVisible = () => {
    if (document.hidden) return;
    void requestSync();
  };
  const onOnline = () => {
    void requestSync();
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", onOnline);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("online", onOnline);
    stopTimers();
  };
}
