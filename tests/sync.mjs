// 天机星盘 · 同步层回归测试：用内存版 NextTodo 模拟对账、限流退避、写入门槛与清理策略
// 运行：node --experimental-transform-types --import ./tests/ts-loader.mjs tests/sync.mjs
// （需要 Node ≥ 22.15：registerHooks 与 TypeScript transform 支持）
import assert from "node:assert/strict";
import { analyze } from "../src/core.ts";

const DAY = 86_400_000;

/* ───────────────────────── 内存版 NextTodo ───────────────────────── */
const callCount = { data: 0, badgeSet: 0, markSet: 0, storageSet: 0 };
const badgeStore = new Map(); // taskId -> Badge
const markStore = new Map(); // day -> Mark
const kv = new Map(); // storage
let failNext = null; // 下一次写入要抛的错误
const badgeSetLog = [];
const markSetLog = [];
const markRanges = [];

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const isoDay = (offset) => {
  const now = new Date();
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  const p = (n) => String(n).padStart(2, "0");
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
};

globalThis.nt = {
  context: { language: "zh", layout: "auto" },
  badges: {
    list: async () => [...badgeStore.entries()].map(([task, badge]) => ({ task, badge: clone(badge) })),
    set: async (ops) => {
      callCount.badgeSet++;
      if (failNext) {
        const err = failNext;
        failNext = null;
        throw err;
      }
      badgeSetLog.push(ops);
      for (const [id, badge] of Object.entries(ops)) {
        if (badge === null) badgeStore.delete(id);
        else badgeStore.set(id, clone(badge));
      }
    },
  },
  marks: {
    list: async (from, to) => {
      markRanges.push([from, to]);
      return [...markStore.entries()]
        .filter(([day]) => day >= from && day <= to)
        .map(([day, mark]) => ({ day, mark: clone(mark) }));
    },
    set: async (ops) => {
      callCount.markSet++;
      if (failNext) {
        const err = failNext;
        failNext = null;
        throw err;
      }
      markSetLog.push(ops);
      for (const [day, mark] of Object.entries(ops)) {
        if (mark === null) markStore.delete(day);
        else markStore.set(day, clone(mark));
      }
    },
  },
  storage: {
    get: async (key) => clone(kv.get(key)),
    set: async (key, value) => {
      callCount.storageSet++;
      kv.set(key, clone(value));
    },
  },
  data: async () => {
    callCount.data++;
    return clone(dataBox);
  },
};

const task = (id, title, status, extra = {}) => ({
  id,
  number: 0,
  folder_id: null,
  title,
  status,
  description: "",
  done_at: null,
  dropped: false,
  start: null,
  due: null,
  sort_key: id,
  assignees: [],
  created_at: Date.now() - 10 * DAY,
  updated_at: Date.now() - DAY,
  ...extra,
});

function buildData() {
  return {
    user: { id: "u1", name: "测试" },
    folders: [
      { id: "f1", name: "毕业设计", color: "blue" },
      { id: "f2", name: "生活", color: "green" },
    ],
    tasks: [
      task("t1", "毕业设计开题", "ready", { folder_id: "f1", due: { date: isoDay(2) } }),
      task("t2", "文献综述", "waiting", { folder_id: "f1", due: { date: isoDay(5) } }),
      task("t3", "实验方案", "ready", { folder_id: "f1", due: { date: isoDay(8) } }),
      task("t4", "买猫粮", "ready", { due: { date: isoDay(0) } }),
      task("t5", "整理相册", "paused", {}),
      task("t6", "还信用卡", "ready", { folder_id: "f2", due: { date: isoDay(-3) } }),
    ],
    dependencies: [
      { before: "t1", after: "t2" },
      { before: "t2", after: "t3" },
    ],
    completions: [],
    shares: [],
    people: [],
    attachments: [],
  };
}

let dataBox = buildData();
const expected = () => analyze(clone(dataBox), "zh", new Date());
const complete = (id) => {
  const t = dataBox.tasks.find((x) => x.id === id);
  t.status = "done";
  t.done_at = Date.now();
};
const errWithCode = (code) => Object.assign(new Error(code), { code });

/* ───────────────────────── 载入被测模块 ───────────────────────── */
const sync = await import("../src/sync.ts");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const statusLog = [];
const offLog = sync.onSyncStatus((s) => statusLog.push({ ...s }));

try {
  /* ── A. 首次对账：星标与日历标记各一次写齐 ── */
  kv.set(sync.STORE_CONFIG, { sync: true }); // 写回默认关闭，这里显式打开
  await sync.requestSync();
  let st = sync.getSyncStatus();
  const ex0 = expected();
  assert.equal(st.phase, "synced");
  assert.equal(st.reason, null);
  assert.equal(st.retryAt, null);
  assert.equal(st.pending, 0);
  assert.equal(st.badgeTotal, Object.keys(ex0.badges).length);
  assert.equal(st.markTotal, Object.keys(ex0.marks).length);
  assert.equal(st.badges, st.badgeTotal);
  assert.equal(st.marks, st.markTotal);
  assert.deepEqual([...badgeStore.keys()].sort(), Object.keys(ex0.badges).sort());
  assert.deepEqual([...markStore.keys()].sort(), Object.keys(ex0.marks).sort());
  for (const [id, badge] of badgeStore) {
    assert.deepEqual(Object.keys(badge).sort(), ["color", "rank", "text", ...(badge.place ? ["place"] : [])].sort());
    assert.equal(badge.text, ex0.badges[id].text);
  }
  assert.equal(callCount.badgeSet, 1, "星标应合并为一次 badges.set");
  assert.equal(callCount.markSet, 1, "日历标记应合并为一次 marks.set");
  assert(statusLog.some((s) => s.phase === "syncing"));
  assert.equal(statusLog.at(-1).phase, "synced");

  /* ── B. 无变化二次对账：零写入 ── */
  let b0 = callCount.badgeSet;
  let m0 = callCount.markSet;
  await sync.requestSync();
  st = sync.getSyncStatus();
  assert.equal(st.phase, "synced");
  assert.equal(st.pending, 0);
  assert.equal(callCount.badgeSet + callCount.markSet, b0 + m0, "无变化不应产生任何写入");

  /* ── C. 数据变化：只写差异项 ── */
  // 完成 t3（命脉，无下游）：只应摘掉 t3 的星标，其余星标不动
  assert(badgeStore.has("t3"), "前置：t3 首轮应有星标");
  complete("t3");
  badgeSetLog.length = 0;
  markSetLog.length = 0;
  b0 = callCount.badgeSet;
  m0 = callCount.markSet;
  await sync.requestSync();
  st = sync.getSyncStatus();
  assert.equal(st.phase, "synced");
  assert.equal(st.pending, 0);
  assert.equal(callCount.badgeSet, b0 + 1);
  assert.equal(callCount.markSet, m0, "星象未变时不应重写日历标记");
  assert.equal(badgeStore.has("t3"), false, "已完成事项的星标应被删除");
  const ex1 = expected();
  assert.deepEqual([...badgeStore.keys()].sort(), Object.keys(ex1.badges).sort());
  // 完成 t3 会改变关键路径：t3 的星标被摘、t6/t1/t4 角色互换；没变化的 t2 不应出现在补丁里
  const patch = badgeSetLog[0];
  assert.equal(patch.t3, null, "已完成事项应下发删除");
  assert.equal(badgeSetLog.length, 1, "应合并为一次 badges.set");
  assert(!("t2" in patch), "未变化的事项不应被重写");
  assert.deepEqual(Object.keys(patch).sort(), ["t1", "t3", "t4", "t6"]);
  assert.notDeepEqual(ex0.badges.t6, ex1.badges.t6, "前置：t6 角色应确实发生变化");
  for (const id of ["t1", "t4", "t6"]) assert.deepEqual(patch[id], ex1.badges[id]);
  for (const id of badgeStore.keys()) assert.deepEqual(badgeStore.get(id), ex1.badges[id]);

  /* ── D. 读不到的事项上的遗留星标：同步开着时不动 ── */
  badgeStore.set("ghost", { text: "别人的", color: "neutral" });
  b0 = callCount.badgeSet;
  await sync.requestSync();
  assert(badgeStore.has("ghost"), "同步开启时不应动读不到的事项上的星标");
  assert.equal(callCount.badgeSet, b0, "无可写差异时不应发写请求");
  assert.equal(sync.getSyncStatus().pending, 0, "外部残留星标不应算进待同步项");

  /* ── E. 关闭同步 → 本插件的星标与日历标记全部清空（含 ghost）── */
  kv.set(sync.STORE_CONFIG, { sync: false });
  badgeSetLog.length = 0;
  markSetLog.length = 0;
  await sync.requestSync(true);
  st = sync.getSyncStatus();
  assert.equal(st.phase, "synced");
  assert.equal(st.badgeTotal, 0);
  assert.equal(st.markTotal, 0);
  assert.equal(st.badges, 0);
  assert.equal(st.marks, 0);
  assert.equal(st.pending, 0);
  assert.equal(badgeStore.size, 0, "关掉同步后本插件星标应全部摘除（含 ghost）");
  assert.equal(markStore.size, 0, "关掉同步后日历标记应全部清空");
  assert.equal(badgeSetLog.length, 1);
  assert.equal(markSetLog.length, 1);

  /* ── F. 重新打开 → 恢复写入 ── */
  kv.set(sync.STORE_CONFIG, { sync: true });
  await sync.requestSync(true);
  st = sync.getSyncStatus();
  assert.equal(st.phase, "synced");
  assert.equal(st.pending, 0);
  assert.equal(badgeStore.size, Object.keys(expected().badges).length);
  assert.equal(markStore.size, Object.keys(expected().marks).length);

  /* ── G. beforeSyncHook：每次对账前先执行，且钩子里的改动先生效 ── */
  let hookCalls = 0;
  sync.setBeforeSyncHook(async () => {
    hookCalls++;
  });
  await sync.requestSync();
  assert.equal(hookCalls, 1);
  sync.setBeforeSyncHook(async () => {
    hookCalls++;
    kv.set(sync.STORE_CONFIG, { sync: false });
  });
  await sync.requestSync();
  assert.equal(hookCalls, 2);
  assert.equal(badgeStore.size, 0, "钩子里写入的开关应先于本次对账生效");
  assert.equal(markStore.size, 0);
  assert.equal(sync.getSyncStatus().badgeTotal, 0);
  kv.set(sync.STORE_CONFIG, { sync: true });
  sync.setBeforeSyncHook(null);
  await sync.requestSync(true);
  assert.equal(sync.getSyncStatus().phase, "synced");
  assert(badgeStore.size > 0);

  /* ── H. 防抖：短时间多次 requestSyncSoon 合并成一次对账 ── */
  const dataBefore = callCount.data;
  sync.requestSyncSoon(30);
  sync.requestSyncSoon(30);
  sync.requestSyncSoon(30);
  await sleep(180);
  assert.equal(callCount.data - dataBefore, 1, "三次防抖触发只应跑一次对账");
  assert.equal(sync.getSyncStatus().phase, "synced");

  /* ── I. 后台常驻：定时兜底 + 回前台/联网触发；stop 后静默 ── */
  let docListeners = [];
  let winListeners = [];
  globalThis.document = {
    hidden: false,
    addEventListener: (k, fn) => docListeners.push([k, fn]),
    removeEventListener: (k, fn) => (docListeners = docListeners.filter((x) => x[0] !== k || x[1] !== fn)),
  };
  globalThis.window = {
    addEventListener: (k, fn) => winListeners.push([k, fn]),
    removeEventListener: (k, fn) => (winListeners = winListeners.filter((x) => x[0] !== k || x[1] !== fn)),
  };
  const stop = sync.startBackgroundSync(40);
  const tickBefore = callCount.data;
  await sleep(140);
  assert(callCount.data - tickBefore >= 2, "后台同步应定时对账");
  const visBefore = callCount.data;
  docListeners.find(([k]) => k === "visibilitychange")[1]();
  winListeners.find(([k]) => k === "online")[1]();
  await sleep(40);
  assert(callCount.data - visBefore >= 2, "回前台与联网事件应触发对账");
  stop();
  assert.equal(docListeners.length, 0);
  assert.equal(winListeners.length, 0);
  const afterStop = callCount.data;
  await sleep(120);
  assert.equal(callCount.data, afterStop, "stop 之后不应再触发对账");
  delete globalThis.document;
  delete globalThis.window;
  await sync.requestSync();
  assert.equal(sync.getSyncStatus().phase, "synced");

  /* ── J. 宿主限流 too_fast：进 pending 排程，退避期内不硬闯，显式刷新可立刻重试 ── */
  assert(badgeStore.has("t6"), "前置：t6 此时应有星标");
  complete("t6");
  failNext = { code: "too_fast" };
  b0 = callCount.badgeSet;
  const t0 = Date.now();
  await sync.requestSync();
  st = sync.getSyncStatus();
  assert.equal(st.phase, "pending", "被限流后应为 pending，而不是假装已同步");
  assert.equal(st.reason, "rate_limit");
  assert(st.retryAt !== null && st.retryAt > t0);
  assert(st.retryAt - t0 >= 60_900 && st.retryAt - t0 <= 66_000, "首次限流退避应约 61–65 秒");
  assert(st.pending > 0, "pending 应如实反映尚未写入的差额");
  assert(st.badges < st.badgeTotal, "未写入前已同步数不能等于目标数");
  assert.equal(callCount.badgeSet, b0 + 1, "被拒后本轮不应继续写");
  assert(badgeStore.has("t6"), "限流后宿主的真实状态不应被改写");
  // 退避期内再来请求：立即返回、不重复撞限流
  await sync.requestSync();
  assert.equal(callCount.badgeSet, b0 + 1, "退避期内不应再次尝试写入");
  assert.equal(sync.getSyncStatus().phase, "pending");
  // 用户显式刷新（bypassBackoff）：跳过等待，立刻重试并成功
  await sync.requestSync(true);
  st = sync.getSyncStatus();
  assert.equal(st.phase, "synced");
  assert.equal(st.reason, null);
  assert.equal(st.retryAt, null);
  assert.equal(st.pending, 0);
  assert.equal(badgeStore.has("t6"), false);
  assert.deepEqual([...badgeStore.keys()].sort(), Object.keys(expected().badges).sort());

  /* ── K. forbidden：不可重试错误直接落 error，不排定时器、不偷偷重试 ── */
  assert(badgeStore.has("t1"), "前置：t1 此时应有星标");
  complete("t1");
  failNext = errWithCode("forbidden");
  b0 = callCount.badgeSet;
  await sync.requestSync();
  st = sync.getSyncStatus();
  assert.equal(st.phase, "error");
  assert.equal(st.reason, "forbidden");
  assert.equal(st.retryAt, null);
  assert(st.pending > 0);
  assert(st.badges < st.badgeTotal);
  assert.equal(callCount.badgeSet, b0 + 1);
  const afterForbidden = callCount.badgeSet;
  await sleep(90);
  assert.equal(sync.getSyncStatus().phase, "error", "不可重试错误不应自行恢复");
  assert.equal(callCount.badgeSet, afterForbidden, "不应有后台定时重试");
  // 下一次正常请求（数据再变 / 用户点重试）立刻恢复
  await sync.requestSync();
  st = sync.getSyncStatus();
  assert.equal(st.phase, "synced");
  assert.equal(st.pending, 0);
  assert.deepEqual([...badgeStore.keys()].sort(), Object.keys(expected().badges).sort());

  /* ── L. 写入预算：本实例 1 分钟写满 24 次后先自我休整，不把宿主额度撞爆 ── */
  // 先抹掉一个已写入的星标，制造一次真实需要写的差量
  {
    const anyBadge = [...badgeStore.keys()][0];
    if (anyBadge) badgeStore.delete(anyBadge);
  }
  // 用 trackedWrite 把本分钟额度灌满（前面各步的真实写入也计入其中）
  for (let i = 0; i < 60; i++) await sync.trackedWrite(async () => {});
  const beforeBudgetRun = callCount.badgeSet;
  const tb = Date.now();
  await sync.requestSync();
  st = sync.getSyncStatus();
  assert.equal(st.phase, "pending");
  assert.equal(st.reason, "budget", "预算耗尽应先于宿主硬上限被识别");
  assert(st.retryAt !== null && st.retryAt > tb);
  assert(st.retryAt - tb <= 61_000, "预算退避不应超过宿主 60 秒窗口");
  assert(st.pending > 0, "预算耗尽时未写入的差异应计入 pending");
  assert(
    st.pending >= Math.max(0, st.badgeTotal - st.badges) + Math.max(0, st.markTotal - st.marks),
    "pending 至少应覆盖缺写的项（改动与删除另计）",
  );
  assert.equal(callCount.badgeSet, beforeBudgetRun, "预算耗尽时不应发出写请求");
  assert.equal(statusLog.at(-1).phase, "pending");
  assert.equal(statusLog.at(-1).reason, "budget");
  sync.__resetWriteBudget();

  /* ── M. 日历标记的查询范围：首次全扫，之后只扫今天 ±7 天 ── */
  markRanges.length = 0;
  await sync.requestSync(true);
  const lastRange = markRanges.at(-1);
  assert(lastRange, "对账应读取一次日历标记");
  const from = new Date(lastRange[0]).getTime();
  const to = new Date(lastRange[1]).getTime();
  assert(
    from > Date.now() - 40 * DAY && to < Date.now() + 40 * DAY,
    `常规对账只该扫今天前后约 7 天，实际 ${lastRange[0]}..${lastRange[1]}`,
  );
  assert.equal(kv.get("oa.sweep"), "1.4.0", "全扫完成后应记下已扫版本，避免每次全量扫描");

  /* ── N. rank 参与一致性比较：只改 rank 也要重写 ── */
  const rankKey = [...badgeStore.keys()][0];
  assert(rankKey, "前置：此时应有至少一个星标");
  const beforeRankSet = callCount.badgeSet;
  badgeStore.set(rankKey, { ...badgeStore.get(rankKey), rank: 999 });
  await sync.requestSync(true);
  assert.equal(callCount.badgeSet, beforeRankSet + 1, "rank 不一致时必须补写，不能认为已同步");
  assert.notEqual(badgeStore.get(rankKey).rank, 999);

  /* ── O. 关闭同步：直接生成清空补丁，不跑推演 ── */
  kv.set(sync.STORE_CONFIG, { sync: false });
  markStore.set(isoDay(-100), { text: "旧", color: "warn" });
  const dataBeforeOff = callCount.data;
  await sync.requestSync(true);
  st = sync.getSyncStatus();
  assert.equal(st.phase, "synced");
  assert.equal(badgeStore.size, 0, "关闭同步应清空本插件的星标");
  assert.equal(markStore.size, 0, "关闭同步应清空本插件的日历标记");
  assert.equal(callCount.data, dataBeforeOff + 1, "关闭同步只读一次数据，不做多余推演请求");
  sync.__resetWriteBudget();
  let sidebar = null;
  const cards = new Map();
  let writes = 0;
  nt.sidebar = {
    get: async () => sidebar,
    set: async (id, value) => {
      assert.equal(id, "atlas");
      sidebar = value;
      writes++;
    },
  };
  nt.cards = {
    list: async () => Array.from(cards, ([name, card]) => ({ name, card })),
    set: async (ops) => {
      writes++;
      for (const [key, value] of Object.entries(ops)) value ? cards.set(key, value) : cards.delete(key);
    },
  };
  await sync.requestSync(true);
  assert(sidebar?.items.length && cards.size === 2);
  assert.equal(writes, 2);
  await sync.requestSync(true);
  assert.equal(writes, 2, "无差异不重写侧栏和卡片");
  cards.delete("oracle");
  await sync.requestSync(true);
  assert.equal(writes, 3);
  assert(cards.has("oracle"));
  kv.set(sync.STORE_CONFIG, { sync: false, sidebar: false, cards: false });
  await sync.requestSync(true);
  assert.equal(sidebar, null);
  assert.equal(cards.size, 0);
} finally {
  offLog();
  sync.stopTimers();
}

console.log(
  "sync: 首次对账、幂等零写、差异补丁、归属保护、开关清空、钩子、防抖、后台、限流退避、错误分类、预算门槛、日历范围、rank 一致性 OK",
);
process.exit(0);
