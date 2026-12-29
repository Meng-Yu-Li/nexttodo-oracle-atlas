// 天机星盘 · 推演引擎回归测试（不依赖浏览器，直接对 src/core.ts 做断言）
// 运行：npm test（Node 22 + --experimental-transform-types + tests/ts-loader.mjs）
import assert from "node:assert/strict";
import {
  addDays,
  analyze,
  dayTime,
  diffDays,
  hashString,
  localDay,
  readingForAgent,
  weekdayName,
} from "../src/core.ts";

const DAY = 86_400_000;
const now = new Date(2026, 11, 24, 10, 0, 0); // 2026-12-24 周四
const today = "2026-12-24";
const day = (delta) => addDays(today, delta);

let passed = 0;
function ok(name) {
  passed++;
  console.log(`  ✓ ${name}`);
}

/* ───────────── 1. 日期与哈希工具 ───────────── */
assert.equal(localDay(now), today);
assert.equal(addDays("2026-12-31", 1), "2027-01-01");
assert.equal(addDays("2026-03-01", -1), "2026-02-28");
assert.equal(diffDays("2026-12-26", "2026-12-24"), 2);
assert.equal(diffDays("2026-12-24", "2026-12-26"), -2);
assert.equal(dayTime("2026-12-24") % DAY, new Date(2026, 11, 24).getTime() % DAY);
assert.equal(weekdayName("2026-12-24", "zh"), "周四");
assert.equal(weekdayName("2026-12-24", "en", true), "Thu");
assert.equal(hashString("abc"), hashString("abc"));
assert.notEqual(hashString("abc"), hashString("abd"));
ok("日期/星期/哈希工具");

/* ───────────── 2. 测试夹具 ───────────── */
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
  created_at: now.getTime() - 10 * DAY,
  updated_at: now.getTime() - DAY,
  ...extra,
});

const folders = [
  { id: "f1", name: "毕业设计", color: "blue", icon: "folder", sort_key: "a", created_at: 0, updated_at: 0 },
  { id: "f2", name: "生活", color: "green", icon: "folder", sort_key: "b", created_at: 0, updated_at: 0 },
];

const makeData = (tasks, deps = [], completions = []) => ({
  user: { id: "u1", name: "测试" },
  folders,
  tasks,
  tags: [],
  dependencies: deps.map(([before, after], i) => ({ id: `d${i}`, before, after, created_at: 0 })),
  completions,
});

/* ───────────── 3. 基础结构 ───────────── */
const baseData = makeData(
  [
    task("t1", "毕业设计开题", "ready", { folder_id: "f1", due: { date: day(2) } }),
    task("t2", "写完文献综述", "ready", { folder_id: "f1", due: { date: day(5) } }),
    task("t3", "答辩", "ready", { folder_id: "f1", due: { date: day(9) } }),
    task("t4", "买猫粮", "ready", { folder_id: "f2", due: { date: day(-3) } }),
    task("t5", "写周报", "waiting", { folder_id: "f2" }),
    task("t6", "已完成的事", "done", { done_at: now.getTime() - DAY }),
  ],
  [
    ["t1", "t2"],
    ["t2", "t3"],
  ],
);
const base = analyze(baseData, "zh", now);

assert.equal(base.state, "live");
assert.equal(base.activeCount, 5);
assert.equal(base.doneCount, 1);
assert.equal(base.overdueCount, 1);
assert.equal(base.chainCount, 2);
assert.deepEqual(base.criticalPath, ["t1", "t2", "t3"]);
assert.equal(base.nodeById.t1.downstream, 2);
assert.equal(base.nodeById.t3.upstream, 2);
assert.equal(base.forecast.runs, 3000);
assert.equal(base.forecast.horizon, 7);
assert.equal(base.bottleneck?.id, "t1");
assert.equal(base.bottleneckActionable, true);
assert.deepEqual(base.unlockers, []);
assert.ok(base.forecast.histogram.length > 0);
assert.ok(base.omen.length > 0 && base.advice.length >= 2);
ok("基础推演结构（依赖、命脉、奇点、宜忌）");

/* 直方图概率必须来自 count，而不是被四舍五入过的显示值 */
const totalCount = base.forecast.histogram.reduce((sum, b) => sum + b.count, 0);
assert.equal(totalCount, base.forecast.runs);
for (const bucket of base.forecast.histogram) {
  assert.equal(bucket.count, Math.round(bucket.prob * base.forecast.runs));
}
ok("直方图 count 与概率一致");

/* ───────────── 4. 紧迫度分段单调 ───────────── */
const urgencySeq = [];
for (let d = -3; d <= 40; d++) {
  const one = analyze(makeData([task("x", "单任务", "ready", { due: { date: day(d) } })]), "zh", now);
  urgencySeq.push([d, one.nodeById.x.urgency]);
}
for (let i = 1; i < urgencySeq.length; i++) {
  const [prevDay, prevU] = urgencySeq[i - 1];
  const [curDay, curU] = urgencySeq[i];
  assert.ok(curU <= prevU + 1e-9, `紧迫度必须随天数单调不增：${prevDay}天=${prevU} 但 ${curDay}天=${curU}`);
}
const u7 = urgencySeq.find(([d]) => d === 7)[1];
const u8 = urgencySeq.find(([d]) => d === 8)[1];
assert.ok(u7 > u8, "7 天到期必须比 8 天更紧，不能出现 50→55.2 的跳变");
ok("紧迫度分段单调（7 天 > 8 天）");

/* ───────────── 5. 暂停阻塞 ───────────── */
const pausedData = makeData(
  [
    task("a", "被暂停的源头", "paused", {}),
    task("b", "直接下游", "ready", {}),
    task("c", "间接下游", "ready", {}),
    task("d", "独立任务", "ready", { due: { date: day(2) } }),
  ],
  [
    ["a", "b"],
    ["b", "c"],
  ],
);
const paused = analyze(pausedData, "zh", now);
assert.equal(paused.nodeById.a.paused, true);
assert.equal(paused.nodeById.b.stuck, true, "前置被暂停时下游必须标记为卡住");
assert.equal(paused.nodeById.c.stuck, true, "卡住要沿依赖链传递");
assert.equal(paused.nodeById.d.stuck, false);
assert.equal(paused.stuckCount, 2);
assert.equal(paused.nodeById.b.actionable, false);
assert.equal(paused.bottleneck?.id, "d", "奇点只能从能开工的事项里选");
assert.ok(paused.forecast.clearProb >= 0 && paused.forecast.clearProb <= 1);
ok("暂停任务阻塞下游并单独计数");

/* 卡住的事项如果截止在窗口内，必须算作必然错过 */
const doomedData = makeData(
  [task("a", "暂停", "paused"), task("b", "被拦住的到期任务", "ready", { due: { date: day(1) } })],
  [["a", "b"]],
);
const doomed = analyze(doomedData, "zh", now);
assert.equal(doomed.forecast.onTimeSample, 1, "卡住但到期的事项要进履约分母");
assert.equal(doomed.forecast.onTimeProb, 0, "它必然错过，不能被算成准时");
ok("卡住事项计入履约概率分母且必然错过");

/* ───────────── 6. 奇点不可执行时给出 unlockers ───────────── */
const blockedData = makeData(
  [
    task("p", "先做的小事", "ready", { due: { date: day(5) } }),
    task("q", "重头戏", "ready", { due: { date: day(0) } }),
    task("r", "后续一", "ready", {}),
    task("s", "后续二", "ready", {}),
  ],
  [
    ["p", "q"],
    ["q", "r"],
    ["q", "s"],
  ],
);
const blocked = analyze(blockedData, "zh", now);
assert.equal(blocked.bottleneck?.id, "q", "奇点仍按引力选，不会被换掉");
assert.equal(blocked.bottleneckActionable, false);
assert.equal(blocked.unlockers.length, 1);
assert.equal(blocked.unlockers[0].id, "p");
assert.equal(blocked.unlockers[0].actionable, true);
const firstAdvice = blocked.advice.find((a) => a.kind === "do");
assert.ok(firstAdvice.text.includes("解锁"), "奇点被挡住时应先讲解锁");
ok("奇点不可执行时给出可立即推进的 unlocker");

/* 速战必须是现在就能开工的 */
assert.equal(blocked.quickWin?.actionable ?? true, true);
assert.notEqual(blocked.quickWin?.id, "q");
ok("速战只在可开工事项里选");

/* ───────────── 7. 循环依赖 ───────────── */
const cycleData = makeData(
  [
    task("c1", "环内一", "ready", { due: { date: day(1) } }),
    task("c2", "环内二", "ready", {}),
    task("c3", "环外", "ready", {}),
  ],
  [
    ["c1", "c2"],
    ["c2", "c1"],
    ["c2", "c3"],
  ],
);
const cycle = analyze(cycleData, "zh", now);
assert.deepEqual([...cycle.cycleNodes].sort(), ["c1", "c2"]);
assert.equal(cycle.nodeById.c1.inCycle, true);
assert.ok(!cycle.criticalPath.includes("c1"), "环内节点不能进命脉");
assert.ok(!cycle.criticalPath.includes("c2"));
ok("循环依赖被单独识别，不污染命脉");

/* ───────────── 8. 产能模型 ───────────── */
const noHistory = analyze(makeData([task("n1", "任务", "ready", { due: { date: day(3) } })]), "zh", now);
assert.equal(noHistory.forecast.capacitySource, "default");
assert.equal(noHistory.forecast.capacityPerDay, 2);
ok("没有历史时用保守默认产能，而不是按待办数量抬高");

const completions = [];
for (let i = 0; i < 28; i++) {
  const count = i % 7 === 5 || i % 7 === 6 ? 0 : 3; // 周末不干活，工作日每天 3 项
  for (let k = 0; k < count; k++) {
    completions.push({
      id: `c${i}-${k}`,
      task_id: `done${i}-${k}`,
      done: `${addDays(today, -i)} 12:00`,
      deleted: false,
    });
  }
}
const steadyHistory = analyze(
  makeData([task("h1", "任务", "ready", { due: { date: day(3) } })], [], completions),
  "zh",
  now,
);
assert.equal(steadyHistory.forecast.capacitySource, "weekday");
assert.ok(
  Math.abs(steadyHistory.forecast.capacityPerDay - completions.length / 28) < 0.01,
  `日均产能应等于历史总完成/28，实际 ${steadyHistory.forecast.capacityPerDay}`,
);
ok("产能按 28 天历史估计");

/* 待办很多也不会把产能推高 */
const many = [];
for (let i = 0; i < 40; i++) many.push(task(`m${i}`, `任务${i}`, "ready", { due: { date: day(2) } }));
const bigBacklog = analyze(makeData(many, [], completions), "zh", now);
const expected7 = bigBacklog.forecast.dailyDone.reduce((s, v) => s + v, 0);
assert.ok(expected7 < 40, "产能有限，不可能七天做完 40 项");
assert.ok(bigBacklog.forecast.spread > 0, "不确定性必须如实体现在 spread 里");
ok("产能约束真实反映在期望完成量上");

/* ───────────── 9. 空盘与全暂停 ───────────── */
const empty = analyze(makeData([]), "zh", now);
assert.equal(empty.state, "empty");
assert.equal(empty.destiny, 0);
assert.equal(empty.pressure, 0);
assert.equal(empty.forecast.clearProb, 1);
assert.equal(empty.forecast.histogram.length, 1);
assert.equal(empty.forecast.histogram[0].prob, 1);
assert.equal(empty.forecast.histogram[0].count, empty.forecast.runs);
assert.equal(empty.forecast.convergence, 1);
assert.equal(empty.weather, "still");
assert.equal(empty.bottleneck, null);
ok("空盘概率为 1 且直方图补 0 项桶");

const allPaused = analyze(makeData([task("p1", "暂停一", "paused"), task("p2", "暂停二", "paused")]), "zh", now);
assert.equal(allPaused.state, "paused-only");
assert.equal(allPaused.destiny, 0);
assert.equal(allPaused.bottleneck, null);
assert.ok(allPaused.omen.length > 0);
ok("全部暂停时给出 pause-only 状态与判词");

/* ───────────── 10. 节律软上限 ───────────── */
const rhythm = (recent, prev) => {
  const list = [];
  for (let i = 0; i < recent; i++)
    list.push({ id: `r${i}`, task_id: `rt${i}`, done: `${today} 09:00`, deleted: false });
  for (let i = 0; i < prev; i++)
    list.push({ id: `p${i}`, task_id: `pt${i}`, done: `${addDays(today, -8)} 09:00`, deleted: false });
  return analyze(makeData([task("s1", "任务", "ready")], [], list), "zh", now).bounds.momentum;
};
assert.ok(rhythm(0, 0) < 20, "零完成量时动量必须很低");
assert.ok(rhythm(4, 0) < 100, "四项完成不该直接顶到 100");
assert.ok(rhythm(12, 0) > rhythm(4, 0), "完成更多，节律应更高");
assert.ok(rhythm(20, 0) <= 96, "节律有软上限");
ok("节律改用软上限，不再过早饱和");

/* ───────────── 11. 种子与控制复杂度 ───────────── */
const repeat = analyze(baseData, "zh", now);

const moved = analyze(
  makeData(
    [
      task("t1", "毕业设计开题", "ready", { folder_id: "f1", due: { date: day(3) } }),
      task("t2", "写完文献综述", "ready", { folder_id: "f1", due: { date: day(5) } }),
      task("t3", "答辩", "ready", { folder_id: "f1", due: { date: day(9) } }),
      task("t4", "买猫粮", "ready", { folder_id: "f2", due: { date: day(-3) } }),
      task("t5", "写周报", "waiting", { folder_id: "f2" }),
      task("t6", "已完成的事", "done", { done_at: now.getTime() - DAY }),
    ],
    [
      ["t1", "t2"],
      ["t2", "t3"],
    ],
  ),
  "zh",
  now,
);
assert.notEqual(moved.simHash, base.simHash, "改了截止日，推演指纹要变");
assert.equal(moved.graphHash, base.graphHash, "依赖没变，图指纹不变");
ok("指纹拆分：图指纹与推演指纹各管一段");

/* 大图不应因为 O(V(V+E)) 传递闭包而卡死：300 个节点 / 600 条边 */
const bigTasks = [];
for (let i = 0; i < 300; i++) bigTasks.push(task(`g${i}`, `节点${i}`, "ready", { due: { date: day(i % 20) } }));
const bigDeps = [];
for (let i = 0; i < 300; i++) {
  bigDeps.push([`g${i}`, `g${(i + 1) % 300}`]);
  bigDeps.push([`g${i}`, `g${(i + 7) % 300}`]);
}
const bigStart = Date.now();
const big = analyze(makeData(bigTasks, bigDeps), "zh", now);
const bigMs = Date.now() - bigStart;
assert.ok(bigMs < 8000, `300 节点推演过慢：${bigMs}ms`);
assert.ok(big.forecast.histogram.length > 0);
ok(`大图推演可完成（${bigMs}ms，含 3000 次模拟）`);

/* ───────────── 12. Agent 读数 ───────────── */
const reading = readingForAgent(base);
assert.equal(reading.state, "live");
assert.ok(reading.hashes.graph && reading.hashes.simulation);
assert.equal(reading.singularity.id, "t1");
assert.ok(Array.isArray(reading.unlockers));
assert.ok(reading.forecast.clearProbability > 0 && reading.forecast.clearProbability <= 1);
assert.ok(reading.forecast.histogram.every((b) => b.probability === b.count / reading.forecast.runs));
ok("Agent 读数带指纹、样本数与原始概率");

/* 1/3000 这种小概率不能被四舍五入成 0 */
const tiny = analyze(
  makeData(
    Array.from({ length: 60 }, (_, i) => task(`y${i}`, `任务${i}`, "ready", { due: { date: day(30 + (i % 5)) } })),
    [],
    [{ id: "z1", task_id: "z1", done: `${today} 09:00`, deleted: false }],
  ),
  "zh",
  now,
);
const tinyReading = readingForAgent(tiny);
const hasTiny = tinyReading.forecast.histogram.some((b) => b.probability > 0 && b.probability < 0.02);
assert.ok(hasTiny || tinyReading.forecast.clearProbability < 0.02, "极小概率必须保留，不能被舍入成 0");
ok("极小概率不被舍入丢失");

const archive = makeData(
  [
    task("off", "旧事项", "ready", { folder_id: "sub" }),
    task("cancel", "已放弃", "dropped", { done_at: now.getTime(), dropped: true }),
    task("deleted", "已撤销", "done", { done_at: now.getTime() }),
    task("ok", "保留", "ready"),
  ],
  [],
  [
    { task_id: "deleted", done: today, deleted: true },
    { task_id: "off", done: today },
  ],
);
archive.folders = [
  { id: "sub", parent_id: "old" },
  { id: "old", archived_at: now.getTime() },
];
const clean = analyze(archive, "zh", now);
assert.deepEqual(
  clean.nodes.map((n) => n.id),
  ["ok"],
);
assert.equal(clean.bounds.recent7, 0);
ok("归档子目录、放弃和撤销记录不计入节律");

const later = makeData([task("later", "下午才可开工", "ready", { start: today, start_time: "14:00" })]);
const early = analyze(later, "zh", now);
assert.equal(early.actionableCount, 0);
assert(!early.advice.some((x) => x.taskId));
assert(!early.omen.includes("先破"));
assert.equal(analyze(later, "zh", new Date(2026, 11, 24, 14)).actionableCount, 1);
ok("同一天的开始时刻影响建议");

for (const report of [
  blocked,
  early,
  analyze(
    makeData([
      task("f", "未来", "waiting", { start: day(1) }),
      task("g", "暂停", "paused", { due: { date: day(-5) } }),
      task("h", "可做", "ready"),
      task("i", "可做二", "ready"),
    ]),
    "zh",
    now,
  ),
]) {
  const ids = report.advice.filter((x) => x.kind === "do" && x.taskId).map((x) => x.taskId);
  assert.equal(ids.length, new Set(ids).size);
  assert(ids.every((id) => report.nodeById[id].actionable));
}
ok("行动建议去重且只指向当前可做的事项");

const updated = { ...archive, completions: [{ task_id: "ok", done: day(-19) }] };
assert.notEqual(analyze(updated, "en", now).simHash, clean.simHash);
assert.deepEqual(analyze(archive, "en", now).forecast, clean.forecast);
ok("28 天内的历史变化刷新推演，切换语言保持结果");
console.log(`\ncore: ${passed} 组断言全部通过`);
