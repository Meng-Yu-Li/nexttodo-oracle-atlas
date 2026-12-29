import { APP_VERSION, loadConfig, saveConfig, type OracleConfig } from "./config";
import { requestSync, stopTimers } from "./sync";

const app = document.querySelector<HTMLElement>("#app")!;
type Flag = "sync" | "sidebar" | "cards";
const t = (zh: string, en: string) => (nt.context.language === "en" ? en : zh);
let generation = 0;
let saving = false;
let reloadAfterSave = false;

function render(config: OracleConfig, status = "") {
  const switches: [Flag, string, string][] = [
    [
      "sync",
      t("星标与日历标记", "Badges and calendar marks"),
      t(
        "给最多 6 项待办加星标，标出未来七天的关键日期。关闭后清除本插件的标记。",
        "Highlight up to six tasks and key dates this week. Turning this off removes the plugin’s marks.",
      ),
    ],
    [
      "sidebar",
      t("左栏摘要", "Sidebar summary"),
      t("在左栏显示天命值和重点事项标题。", "Show your score and key task titles in the sidebar."),
    ],
    [
      "cards",
      t("插件卡片", "Plugin cards"),
      t(
        "向小组件和其他插件提供今日天机和七天推演。批语可能包含事项标题。",
        "Share the daily reading and forecast with widgets and other plugins. Readings can contain task titles.",
      ),
    ],
  ];
  app.innerHTML = `<nt-card label="${t("天机星盘", "Oracle Atlas")} · v${APP_VERSION}">
    ${switches
      .map(
        ([key, title, note]) =>
          `<nt-row>${title}<span slot="sub">${note}</span>
        <nt-switch slot="end" aria-label="${title}" data-toggle="${key}" ${config[key] ? "checked" : ""}></nt-switch>
      </nt-row>`,
      )
      .join("")}
  </nt-card>
  <nt-card label="${t("星图动效", "Star motion")}">
    <nt-segmented value="${config.motion}" aria-label="${t("星图动效", "Star motion")}">
      <option value="system">${t("跟随系统", "System")}</option>
      <option value="full">${t("开启", "On")}</option>
      <option value="reduced">${t("关闭", "Off")}</option>
    </nt-segmented>
    <span slot="note">${t("关闭后仍可手动旋转星图。", "You can still rotate the chart by hand.")}</span>
  </nt-card><p role="status">${status}</p>`;
  app.querySelectorAll<HTMLElement>("[data-toggle]").forEach((el) => {
    const key = el.dataset.toggle as Flag;
    el.addEventListener("change", () => void apply(config, { [key]: !config[key] }));
  });
  const motion = app.querySelector<HTMLSelectElement>("nt-segmented")!;
  motion.addEventListener("change", () => {
    if (["system", "full", "reduced"].includes(motion.value))
      void apply(config, { motion: motion.value as OracleConfig["motion"] });
  });
}

async function apply(previous: OracleConfig, patch: Partial<OracleConfig>) {
  if (saving) return;
  saving = true;
  generation++;
  app.inert = true;
  let status: string;
  try {
    // Merge only the changed field with the latest account settings.
    const next = { ...(await loadConfig()), ...patch };
    if (!(await saveConfig(next))) throw Error("save");
    status = t("已保存", "Saved");
    render(next, status);
    if (!patch.motion) void requestSync(true);
  } catch {
    status = t("保存失败，已恢复原设置", "Could not save. Previous settings restored.");
    render(previous, status);
  } finally {
    saving = false;
    app.inert = false;
  }
  if (reloadAfterSave) {
    reloadAfterSave = false;
    await reload(status);
  }
}

async function reload(status = "") {
  if (saving) {
    // 保存期间收到的设置变化合并成一次重读，以宿主最终存下的值为准。
    reloadAfterSave = true;
    return;
  }
  const mine = ++generation;
  document.documentElement.lang = nt.context.language === "en" ? "en" : "zh";
  try {
    const config = await loadConfig();
    if (mine === generation) render(config, status);
  } catch {
    if (mine !== generation) return;
    app.innerHTML = `<nt-button>${t("读取设置失败，点此重试", "Could not load settings. Retry")}</nt-button>`;
    app.firstElementChild?.addEventListener("click", () => void reload());
  }
}
nt.on("context", () => reload());
nt.on("data", () => reload());
window.addEventListener("pagehide", stopTimers);
void reload();
