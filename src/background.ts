import type { Json } from "@nexttodo/plugin";
import { analyze, readingForAgent } from "./core";
import { requestSync, requestSyncSoon, startBackgroundSync } from "./sync";

/* 后台入口：NextTodo 开着、没锁定时常驻运行，不显示界面。
 * 除了给 AI Agent 提供只读的「天机」动作，还负责在页面不打开时对账补写星标与日历标记。 */

nt.actions.handle("reading", async () => {
  const data = await nt.data();
  const lang = nt.context.language === "en" ? "en" : "zh";
  return readingForAgent(analyze(data, lang)) as unknown as Json;
});

nt.on("card.refresh", () => requestSync());

const stop = startBackgroundSync(60_000);

let changedTimer: ReturnType<typeof setTimeout> | undefined;
nt.on("changed", () => {
  if (changedTimer !== undefined) clearTimeout(changedTimer);
  changedTimer = setTimeout(() => {
    changedTimer = undefined;
    void requestSync();
  }, 400);
});

nt.on("context", () => {
  requestSyncSoon(200);
});

void requestSync();

window.addEventListener("pagehide", () => {
  if (changedTimer !== undefined) clearTimeout(changedTimer);
  stop();
});