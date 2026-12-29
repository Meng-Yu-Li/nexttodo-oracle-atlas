import { addDays, analyze, localDay } from "./core";

const root = document.querySelector("main")!;
let generation = 0;
let refreshAt = "";

async function showToday() {
  const current = ++generation;
  const lang = nt.context.language === "en" ? "en" : "zh";
  const zh = lang === "zh";
  document.documentElement.lang = lang;
  try {
    const data = await nt.data();
    if (generation !== current) return;
    const now = new Date();
    const a = analyze(data, lang, now);
    // 时间变化不会触发 data。仅在今天下一个开始时刻或次日零点重新读取。
    const time = now.toTimeString().slice(0, 5);
    refreshAt = addDays(a.today, 1) + " 00:00";
    for (const { task } of a.nodes) {
      if (task.start === a.today && task.start_time && task.start_time > time) {
        const start = a.today + " " + task.start_time;
        if (start < refreshAt) refreshAt = start;
      }
    }
    const card = document.createElement("nt-card");
    card.setAttribute("label", a.weatherLabel + " · " + (zh ? "可开工 " : "Ready ") + a.actionableCount);
    const summary = document.createElement("p");
    summary.textContent = a.omen;
    card.append(summary);
    for (const item of a.advice
      .filter((x) => x.kind === "do" && x.taskId && a.nodeById[x.taskId]?.actionable)
      .slice(0, 3)) {
      const row = document.createElement("nt-row");
      row.setAttribute("clickable", "");
      row.setAttribute("chevron", "");
      row.textContent = a.nodeById[item.taskId!]!.title;
      const note = document.createElement("span");
      note.slot = "sub";
      note.textContent = item.text;
      row.append(note);
      row.onclick = async () => {
        try {
          await nt.ui.open(item.taskId!);
        } catch {
          await nt.ui.toast(zh ? "请在星盘中查看该事项" : "Open the task in Oracle Atlas");
        }
      };
      card.append(row);
    }
    root.replaceChildren(card);
  } catch {
    if (current !== generation) return;
    const retry = document.createElement("nt-button");
    retry.textContent = zh ? "读取失败，点此重试" : "Could not load. Retry";
    retry.onclick = showToday;
    root.replaceChildren(retry);
  }
}
nt.on("context", showToday);
nt.on("data", showToday);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void showToday();
});
const timer = window.setInterval(() => {
  const now = new Date();
  if (!document.hidden && refreshAt && localDay(now) + " " + now.toTimeString().slice(0, 5) >= refreshAt) {
    refreshAt = "";
    void showToday();
  }
}, 60_000);
window.addEventListener("pagehide", () => window.clearInterval(timer));
void showToday();
