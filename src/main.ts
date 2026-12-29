import "./style.css";
import type { Data } from "@nexttodo/plugin";
import { FOCUS_ITEMS } from "./surfaces";
import { analyze, localDay, type Analysis, type AtlasNode, type Lang, type Role } from "./core";
import { APP_VERSION, DEFAULT_CONFIG, loadConfig, reduceMotion, saveConfig, type OracleConfig } from "./config";
import { AtlasCanvas } from "./atlas";
import { getSyncStatus, onSyncStatus, requestSync, stopTimers, type SyncReason } from "./sync";

const app = document.querySelector<HTMLElement>("#app")!;
const zh = () => lang === "zh";
const t = (zhText: string, enText: string) => (zh() ? zhText : enText);
const esc = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!,
  );

let lang: Lang = nt.context.language === "en" ? "en" : "zh";
let data: Data | null = null;
let analysis: Analysis | null = null;
let selectedId: string | null = null;
let atlas: AtlasCanvas | null = null;
let config: OracleConfig = { ...DEFAULT_CONFIG };
let syncOn = config.sync;
let booting = true;
let loadError: string | null = null;
let lunarLine = "";
let lunarCache = "";
let lunarGeneration = 0;
let lastDay = localDay();
let lastTime = new Date().toTimeString().slice(0, 5);
let dayTimer: number | undefined;
let reloadTimer: number | undefined;
let busy = false;
/** 请求代数：新的加载/刷新会让旧请求的结果作废，避免旧数据盖掉新数据。 */
let loadGeneration = 0;
let actionStatus = "";
let lastActionAt = 0;

function icon(name: string, cls = ""): string {
  const set = (body: string) =>
    `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  switch (name) {
    case "refresh":
      return set('<path d="M20 11a8 8 0 1 0-2.3 6.1"/><path d="M20 4v7h-7"/>');
    case "spark":
      return set(
        '<path d="M12 3l1.8 5.1L19 10l-5.2 1.9L12 17l-1.8-5.1L5 10l5.2-1.9L12 3Z"/><path d="M19 16l.7 1.8L21.5 18.5l-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7L19 16Z"/>',
      );
    case "external":
      return set('<path d="M7 17 17 7"/><path d="M9 7h8v8"/>');
    case "arrow":
      return set('<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>');
    case "orbit":
      return set(
        '<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-32 12 12)"/><circle cx="19" cy="7" r="1" fill="currentColor" stroke="none"/>',
      );
    case "moon":
      return set(
        '<path d="M20 14.5A8 8 0 0 1 9.5 4 8.4 8.4 0 1 0 20 14.5Z"/><path d="M17 4l.5 1.5L19 6l-1.5.5L17 8l-.5-1.5L15 6l1.5-.5L17 4Z"/>',
      );
    case "bolt":
      return set('<path d="M13 3 5 13h6l-1 8 8-10h-6l1-8Z"/>');
    case "cloud":
      return set(
        '<path d="M7 18a4.5 4.5 0 0 1-.5-9 5.6 5.6 0 0 1 10.8 1.5A3.8 3.8 0 0 1 17 18H7Z"/><path d="M9 21l1-1.5M13 21l1-1.5"/>',
      );
    case "wind":
      return set(
        '<path d="M3 8h11a3 3 0 1 0-3-3"/><path d="M3 12h16a3 3 0 1 1-3 3"/><path d="M3 16h7a2.5 2.5 0 1 1-2.5 2.5"/>',
      );
    case "sun":
      return set(
        '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8"/>',
      );
    case "check":
      return set('<path d="M20 6 9 17l-5-5"/>');
    case "cross":
      return set('<path d="M6 6l12 12M18 6 6 18"/>');
    case "shield":
      return set(
        '<path d="M12 3 4.5 6v5.3c0 4.4 3 8 7.5 9.7 4.5-1.7 7.5-5.3 7.5-9.7V6L12 3Z"/><path d="M9.2 12.2l2 2 3.8-4"/>',
      );
    case "compass":
      return set('<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2.1 4.9-4.9 2.1 2.1-4.9 4.9-2.1Z"/>');
    case "folder":
      return set(
        '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2.5h7.5A2.5 2.5 0 0 1 21 10v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z"/>',
      );
    case "reset":
      return set('<path d="M4 12a8 8 0 1 0 2.4-5.7L4 9"/><path d="M4 4v5h5"/>');
    default:
      return set('<circle cx="12" cy="12" r="8"/>');
  }
}

function weatherIcon(key: Analysis["weather"]): string {
  switch (key) {
    case "still":
      return icon("moon");
    case "storm":
      return icon("bolt");
    case "cloud":
      return icon("cloud");
    case "flow":
      return icon("wind");
    case "clear":
      return icon("sun");
    default:
      return icon("spark");
  }
}

const ROLE_TONE: Record<Role, string> = {
  singularity: "error",
  quick: "primary",
  critical: "warn",
  spark: "chart",
};

function roleName(role: Role): string {
  const map: Record<Role, [string, string]> = {
    singularity: ["奇点", "Singularity"],
    quick: ["速战", "Quick win"],
    critical: ["命脉", "Lifeline"],
    spark: ["星火", "Spark"],
  };
  return zh() ? map[role][0] : map[role][1];
}

function dueLabel(node: AtlasNode): string {
  const o = node.dueOffset;
  if (o === null) return t("无期限", "No date");
  if (o < 0) return t(`逾期 ${node.overdueDays} 天`, `${node.overdueDays}d overdue`);
  if (o === 0) return t("今天截止", "Due today");
  if (o === 1) return t("明天截止", "Due tomorrow");
  return t(`${o} 天后截止`, `Due in ${o}d`);
}

function dueShort(node: AtlasNode): string {
  const o = node.dueOffset;
  if (o === null) return "—";
  if (o < 0) return t(`晚${node.overdueDays}天`, `${node.overdueDays}d late`);
  if (o === 0) return t("今天", "Today");
  if (o === 1) return t("明天", "Tmrw");
  return t(`${o}天后`, `+${o}d`);
}

/** 按字符数硬截断：侧边栏/卡片的字数是接口硬约束，超了整条会被拒。 */
function short(text: string, max: number): string {
  const chars = Array.from(text.trim());
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
}

function hexSeed(seed: number): string {
  return (seed >>> 0).toString(16).toUpperCase().padStart(6, "0").slice(-6);
}

function folderDotVar(color: string | null): string {
  if (!color) return "var(--nt-outline)";
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return color;
  return `var(--nt-color-${color})`;
}

/* ----------------------------- Shell ----------------------------- */

function shellHtml(): string {
  return `<div class="ora">
    <header class="masthead" id="masthead"></header>
    <section class="hero" id="hero">
      <div class="sky-card panel">
        <div class="sky-wrap" id="sky-wrap">
          <canvas id="atlas-canvas" tabindex="0" role="img" aria-label="${esc(t("天机星盘：任务星图", "Oracle Atlas star map"))}"></canvas>
          <div class="sky-top">
            <span class="sky-chip live"><i class="live-dot"></i><span>ORACLE ATLAS · LIVE</span></span>
            <span class="sky-chip subtle" id="sky-sim-chip">3,000 ${esc(t("条时间线", "timelines"))}</span>
          </div>
          <div class="sky-bottom">
            <span class="sky-hint">${esc(t("拖动旋转 · 点按星体", "Drag to rotate · Tap a star"))}</span>
            <button class="sky-reset" id="reset-orbit" type="button" aria-label="${esc(t("重置视角", "Reset view"))}" title="${esc(t("重置视角", "Reset view"))}">${icon("reset")}</button>
          </div>
        </div>
        <div class="sky-foot" id="sky-foot"></div>
        <details class="finder" id="finder" hidden>
          <summary><span id="finder-label"></span></summary>
          <input type="search" autocomplete="off" id="star-search">
          <div class="finder-types" id="finder-types"></div>
          <div id="matches"></div>
        </details>
      </div>
      <aside class="reading" id="reading"></aside>
    </section>
    <div id="below"></div>
    <footer class="ora-footer" id="footer"></footer>
  </div>`;
}

function skeletonReading(): string {
  return `<div class="panel skeleton-card" aria-busy="true">
      <div class="sk sk-line w40"></div>
      <div class="sk sk-title"></div>
      <div class="sk sk-line w70"></div>
      <div class="sk-grid"><div class="sk sk-tile"></div><div class="sk sk-tile"></div><div class="sk sk-tile"></div><div class="sk sk-tile"></div></div>
    </div>
    <div class="panel skeleton-card" aria-busy="true">
      <div class="sk sk-line w30"></div>
      <div class="sk sk-verse"></div>
      <div class="sk sk-line w80"></div>
      <div class="sk-gauges"><div class="sk sk-ring"></div><div class="sk sk-ring"></div><div class="sk sk-ring"></div></div>
    </div>`;
}

function skeletonBelow(): string {
  return `<div class="grid-two">
      <div class="panel skeleton-card"><div class="sk sk-line w30"></div><div class="sk sk-block"></div></div>
      <div class="panel skeleton-card"><div class="sk sk-line w30"></div><div class="sk sk-block"></div></div>
    </div>`;
}

/* ----------------------------- Header ----------------------------- */

function renderHeader() {
  const el = document.querySelector<HTMLElement>("#masthead");
  if (!el) return;
  const busyCls = busy ? " spinning" : "";
  el.innerHTML = `
    <div class="masthead-top">
      <div class="kicker"><span class="kicker-star">✦</span> ORACLE ATLAS </div>
      <button class="refresh-btn${busyCls}" id="refresh" type="button" ${busy ? "disabled" : ""} aria-label="${esc(t("重新推演", "Recalculate"))}">
        ${icon("refresh")}<span>${esc(t("重推", "Recast"))}</span>
      </button>
    </div>
    <div class="title-row">
      <div>
        <h1 class="page-title">${esc(t("天机星盘", "Oracle Atlas"))}</h1>
        <p class="lede">${
          analysis
            ? esc(
                t(
                  `可开工 ${analysis.actionableCount} 项 · 今日截止 ${analysis.dueTodayCount} 项 · 逾期 ${analysis.overdueCount} 项`,
                  `${analysis.actionableCount} ready · ${analysis.dueTodayCount} due today · ${analysis.overdueCount} overdue`,
                ),
              )
            : esc(t("正在读取事项…", "Loading tasks…"))
        }</p>
      </div>
      <div class="seal" aria-hidden="true"><span>${esc(t("机", "天"))}</span></div>
    </div>
    <div class="masthead-meta">
      ${lunarLine ? `<span class="meta-chip">${esc(lunarLine)}</span>` : ""}
      ${analysis ? `<span class="meta-chip mono">${esc(t("星盘编号", "CHART"))} #${hexSeed(analysis.seed)}</span>` : ""}
      ${analysis && analysis.activeCount > 0 ? `<span class="meta-chip">${esc(t(`${analysis.activeCount} 颗主星在轨`, `${analysis.activeCount} stars in orbit`))}</span>` : ""}
    </div>`;
}

/* ----------------------------- Reading column ----------------------------- */

function roleSentence(node: AtlasNode): string {
  if (node.paused)
    return t(
      "此星已暂停，暂不参与今日推演；需要时再将它唤醒。",
      "Paused star: it sits out today's forecast until resumed.",
    );
  if (node.task.status === "waiting" && node.blockedBy.length) {
    return t(
      `还有 ${node.upstream} 项上游事项，先从可以开工的前置事项着手。`,
      `It is still waiting on ${node.upstream || "upstream"} star${node.upstream === 1 ? "" : "s"}; move those first and it will answer.`,
    );
  }
  switch (node.role) {
    case "singularity":
      if (!node.actionable) {
        return t(
          `它引力最高，但现在还开不了工：${node.blockedBy.length} 项前置没完成。宜忌里会先给你一颗能立刻推进的星。`,
          `Highest gravity, but not startable yet: ${node.blockedBy.length} prerequisite${node.blockedBy.length === 1 ? "" : "s"} unfinished. The advice list points at something you can move now.`,
        );
      }
      return node.downstream > 0
        ? t(
            `牵动 ${node.downstream} 项后续星轨，是今日最该先破的奇点。`,
            `It moves ${node.downstream} downstream tracks: today's singularity to break first.`,
          )
        : t(
            "当前星盘优先级最高的主星，先破此局，余星自明。",
            "The highest-priority star today: break it and the rest of the map clears.",
          );
    case "quick":
      return t(
        "不牵动后续、适合立刻收束的速胜星；拿下一城，先回一口心气。",
        "A quick, low-gravity win with nothing waiting behind it: take one gate and recover momentum.",
      );
    case "critical":
      return t(
        `位于 ${analysis?.criticalPath.length ?? 1} 步关键路径上，拖延它会顺延整条因果链。`,
        `On a ${analysis?.criticalPath.length ?? 1}-step critical path: delaying it delays the whole chain.`,
      );
    case "spark":
      return t(
        `完成后可点亮 ${node.downstream} 项后续星火，是杠杆最高的支点。`,
        `Finishing it unlocks ${node.downstream} downstream sparks: the highest-leverage move.`,
      );
    default:
      return t(
        "暂未承担特殊星位，但仍在星野中按自己的轨道运行。",
        "No special role yet, but still moving on its own orbit.",
      );
  }
}

/** 一句话说清这颗星现在能不能动手——这是 1.3.0 最重要的一条诚实性修复。 */
function stateSentence(node: AtlasNode): string {
  if (node.paused)
    return t(
      "状态：已暂停（不参与推演，但仍会挡住它的下游）。",
      "Status: paused (out of the forecast, but it still blocks its downstream).",
    );
  if (node.stuck) {
    return t(
      `状态：卡在暂停事项之后，不唤醒上游就永远做不了；星盘已把它从「可执行」里剔除。`,
      "Status: trapped behind a paused task. It cannot be done until the upstream wakes, so it is out of the workable board.",
    );
  }
  if (node.actionable) {
    return t("可以现在开始。", "Ready to start now.");
  }
  if (node.blockedBy.length > 0) {
    const names = node.blockedBy
      .slice(0, 2)
      .map((id) => `「${short(analysis?.nodeById[id]?.title ?? id, 12)}」`)
      .join("、");
    return t(
      `状态：还差 ${node.blockedBy.length} 项前置（${names}${node.blockedBy.length > 2 ? " 等" : ""}），完成后再推进。`,
      `Status: ${node.blockedBy.length} unfinished prerequisite${node.blockedBy.length === 1 ? "" : "s"} first.`,
    );
  }
  if (
    node.task.start &&
    node.task.start_time &&
    node.startOffset === 0 &&
    node.task.start_time > new Date().toTimeString().slice(0, 5)
  )
    return t("今天 " + node.task.start_time + " 起可做。", "Starts today at " + node.task.start_time + ".");
  if (node.status === "waiting" && !node.startOffset)
    return t(
      "状态：在等外部条件，先把它解除等待再谈推演。",
      "Status: waiting on something outside; unblock it before the forecast can help.",
    );
  const so = node.startOffset;
  if (so !== null && so > 0)
    return t(`状态：已安排在未来第 ${so} 天开始。`, `Status: scheduled to start in ${so} day${so === 1 ? "" : "s"}.`);
  return t("状态：等待星盘重新校准。", "Status: waiting for the atlas to recast.");
}

function renderSelectedCard(): string {
  if (!analysis) return "";
  if (analysis.activeCount === 0) {
    return `<div class="panel focus-card empty-focus">
      <div class="empty-orbit">${icon("moon")}</div>
      <h2>${esc(t("星图尚未点亮", "The atlas is still dark"))}</h2>
      <p>${esc(t("在 NextTodo 里添加第一件事项，星盘会自动捕捉它的轨道，开始推演。", "Add your first task in NextTodo and the chart will catch its orbit and begin to read the sky."))}</p>
    </div>`;
  }
  const node = selectedId ? analysis.nodeById[selectedId] : null;
  if (!node) {
    return `<div class="panel focus-card"><p class="muted">${esc(t("点按星盘中的星体，查看它的因果与天机。", "Tap a star in the chart to inspect its gravity and fate."))}</p></div>`;
  }
  const tone = node.role ? ROLE_TONE[node.role] : "neutral";
  const rolePill = node.role
    ? `<span class="pill tone-${tone}">${node.role === "singularity" ? icon("spark") : `<i class="dot dot-${tone}"></i>`}<span>${esc(roleName(node.role))}</span></span>`
    : `<span class="pill tone-neutral"><i class="dot dot-neutral"></i><span>${esc(t("游星", "Drifter"))}</span></span>`;
  const overdue = node.dueOffset !== null && node.dueOffset < 0;
  return `<div class="panel focus-card" id="focus-card">
    <div class="card-head">
      <span class="eyebrow">${esc(t("天机焦点", "FOCUS STAR"))}</span>
      ${rolePill}
    </div>
    <h2 class="focus-title">${esc(node.title)}</h2>
    <p class="focus-role">${esc(roleSentence(node))}</p>
    <p class="focus-state">${esc(stateSentence(node))}</p>
    <div class="stat-grid">
      <div class="stat">
        <span class="stat-label">${esc(t("截止", "Due"))}</span>
        <strong class="stat-value${overdue ? " is-alert" : ""}">${esc(dueLabel(node))}</strong>
      </div>
      <div class="stat">
        <span class="stat-label">${esc(t("星域", "Domain"))}</span>
        <strong class="stat-value"><i class="fdot" style="background:${esc(folderDotVar(node.folderColor))}"></i>${esc(node.folderName)}</strong>
      </div>
      <div class="stat">
        <span class="stat-label">${esc(t("因果引力", "Gravity"))}</span>
        <strong class="stat-value">${esc(t(`解锁 ${node.downstream} · 依赖 ${node.upstream}`, `${node.downstream} after · ${node.upstream} before`))}</strong>
      </div>
      <div class="stat">
        <span class="stat-label">${esc(t("星等", "Magnitude"))}</span>
        <strong class="stat-value mono">${Math.round(node.score)}</strong>
      </div>
    </div>
    <div class="focus-actions">
      <nt-button class="open-btn" data-open="${esc(node.id)}">${icon("external")}<span>${esc(t("打开事项", "Open task"))}</span></nt-button>
      <span class="focus-hint">${esc(t("点按其他星体可切换焦点", "Tap another star to switch focus"))}</span>
    </div>
  </div>`;
}

function gaugeHtml(label: string, valueText: string, pct: number, tone: string, sub: string): string {
  return `<div class="gauge-wrap">
    <div class="gauge tone-${tone}" style="--v:${Math.max(0, Math.min(100, Math.round(pct)))}" role="img" aria-label="${esc(label)} ${esc(valueText)}">
      <span class="gauge-val">${esc(valueText)}</span>
    </div>
    <strong class="gauge-label">${esc(label)}</strong>
    <span class="gauge-sub">${esc(sub)}</span>
  </div>`;
}

function renderOracleCard(): string {
  if (!analysis) return "";
  const f = analysis.forecast;
  const clearPct = Math.round(f.clearProb * 100);
  const loadTone = analysis.pressure >= 68 ? "error" : analysis.pressure >= 48 ? "warn" : "chart";
  const loadWord =
    analysis.pressure >= 68
      ? t("过载", "Heavy")
      : analysis.pressure >= 48
        ? t("偏紧", "Tight")
        : analysis.pressure >= 25
          ? t("平稳", "Steady")
          : t("轻盈", "Light");
  const weatherTone = analysis.weather === "storm" ? "error" : analysis.weather === "cloud" ? "warn" : "primary";
  const micro =
    analysis.activeCount === 0
      ? ""
      : `<div class="micro-row">
        <span><i>${esc(t("逾期", "Overdue"))}</i><b>${analysis.overdueCount}</b></span>
        <span><i>${esc(t("今日", "Today"))}</i><b>${analysis.dueTodayCount}</b></span>
        <span><i>${esc(t("锁定", "Waiting"))}</i><b>${analysis.waitingCount}</b></span>
        ${analysis.stuckCount > 0 ? `<span class="is-alert"><i>${esc(t("卡住", "Trapped"))}</i><b>${analysis.stuckCount}</b></span>` : ""}
        <span><i>${esc(t("可开工", "Doable"))}</i><b>${analysis.actionableCount}</b></span>
        <span><i>${esc(t("活跃", "Active"))}</i><b>${analysis.activeCount}</b></span>
      </div>`;
  const gaugeRow =
    analysis.activeCount === 0
      ? ""
      : `<div class="gauges">
          ${gaugeHtml(t("天命值", "Destiny"), String(analysis.destiny), analysis.destiny, "primary", t("今日气运", "Today's fate"))}
          ${gaugeHtml(t("破局概率", "Clear odds"), `${clearPct}%`, clearPct, "chart", t("7 天清盘", "7-day clear"))}
          ${gaugeHtml(t("心流负荷", "Load"), String(analysis.pressure), analysis.pressure, loadTone, loadWord)}
        </div>`;
  return `<div class="panel oracle-card" id="oracle-card">
    <div class="oracle-head">
      <div class="weather-wrap">
        <span class="weather-icon tone-${weatherTone}">${weatherIcon(analysis.weather)}</span>
        <div>
          <span class="eyebrow">${esc(t("星象天气", "SKY WEATHER"))}</span>
          <strong class="weather-name">${esc(analysis.weatherLabel)}</strong>
        </div>
      </div>
      <span class="pill tone-${weatherTone} weather-note">${esc(analysis.weatherDesc)}</span>
    </div>
    <div class="omen-block">
      <span class="eyebrow">${esc(t("今日天机", "TODAY'S OMEN"))}</span>
      <blockquote class="omen">${esc(analysis.omen)}</blockquote>
    </div>
    ${gaugeRow}
    ${micro}
  </div>`;
}

function renderReading() {
  const el = document.querySelector<HTMLElement>("#reading");
  if (!el) return;
  if (booting && !analysis) {
    el.innerHTML = skeletonReading();
    return;
  }
  if (loadError) {
    el.innerHTML = `<div class="panel error-card">
      <span class="eyebrow">${esc(t("星盘失准", "CHART OFFLINE"))}</span>
      <h2>${esc(t("读取星图时出了点意外", "The stars refused to align"))}</h2>
      <p>${esc(loadError)}</p>
      <button class="refresh-btn" id="retry" type="button">${icon("refresh")}<span>${esc(t("重新校准", "Retry"))}</span></button>
    </div>`;
    return;
  }
  el.innerHTML = renderSelectedCard() + renderOracleCard();
}

/* ----------------------------- Below sections ----------------------------- */

function adviceHtml(): string {
  if (!analysis) return "";
  const doItems = analysis.advice.filter((a) => a.kind === "do");
  const avoidItems = analysis.advice.filter((a) => a.kind === "avoid");
  const toneFor = (role: string) => {
    if (role === "singularity") return "error";
    if (role === "quick") return "primary";
    if (role === "spark") return "chart";
    if (role === "account") return "warn";
    return "primary";
  };
  const doRows = doItems
    .map((item) => {
      const inner = `<span class="advice-mark tone-${toneFor(item.role)}">${item.taskId ? icon("spark") : icon("orbit")}</span>
        <span class="advice-copy">${esc(item.text)}</span>
        ${item.taskId ? `<span class="advice-go">${icon("arrow")}</span>` : ""}`;
      return item.taskId
        ? `<button class="advice-row do" type="button" data-open="${esc(item.taskId)}">${inner}</button>`
        : `<div class="advice-row do">${inner}</div>`;
    })
    .join("");
  const avoidRows = avoidItems
    .map(
      (item) => `<div class="avoid-row">
        <span class="advice-mark tone-warn">${icon("cross")}</span>
        <span class="advice-copy">${esc(item.text)}</span>
      </div>`,
    )
    .join("");
  return `<div class="panel advice-panel">
    <div class="panel-head">
      <div>
        <span class="eyebrow">${esc(t("今日行动", "TODAY'S MOVES"))}</span>
        <h3>${esc(t("宜忌", "Do & Don't"))}</h3>
      </div>
      <span class="head-stamp">${esc(t("照星盘走", "Follow the map"))}</span>
    </div>
    <div class="advice-grid">
      <div class="advice-do">
        <span class="column-label tone-primary">${esc(t("宜", "DO"))}</span>
        ${doRows}
      </div>
      <div class="advice-avoid">
        <span class="column-label tone-warn">${esc(t("忌", "DON'T"))}</span>
        ${avoidRows}
      </div>
    </div>
  </div>`;
}

function futureHtml(): string {
  if (!analysis) return "";
  const f = analysis.forecast;
  const hist = f.histogram;
  const maxProb = Math.max(...hist.map((b) => b.prob), 0.0001);
  const modeBucket = hist.find((b) => b.mode) ?? hist[0];
  const modeLabel = modeBucket ? modeBucket.label : "0";
  const bars = hist
    .map((b, i) => {
      const h = Math.max(4, Math.round((b.prob / maxProb) * 100));
      const pct = Math.round(b.prob * 1000) / 10;
      const title =
        b.min === b.max
          ? t(`剩余 ${b.min} 项：${pct}%`, `Remaining ${b.min}: ${pct}%`)
          : t(`剩余 ${b.min}+ 项：${pct}%`, `Remaining ${b.min}+: ${pct}%`);
      return `<div class="bar-col">
        <div class="bar-track">
          <span class="bar${b.mode ? " mode" : ""}" style="--h:${h};--d:${i * 45}ms" title="${esc(title)}"><i>${pct}%</i></span>
        </div>
        <span class="bar-label">${esc(b.label)}</span>
      </div>`;
    })
    .join("");
  const statTile = (label: string, value: string, sub: string) =>
    `<div class="mini-stat"><span>${esc(label)}</span><strong class="mono">${esc(value)}</strong><i>${esc(sub)}</i></div>`;
  return `<div class="panel future-panel">
    <div class="panel-head">
      <div>
        <span class="eyebrow">MONTE CARLO · ${f.runs.toLocaleString("en-US")}</span>
        <h3>${esc(t("三千种未来", "Three Thousand Futures"))}</h3>
      </div>
      <span class="head-callout">
        <i>${esc(t("最可能未来", "Most likely"))}</i>
        <b>${esc(t(`余 ${modeLabel} 项`, `Remaining ${modeLabel}`))}</b>
        <em>${Math.round((modeBucket?.prob ?? 0) * 100)}%</em>
      </span>
    </div>
    <div class="chart-wrap">
      <div class="chart-axis-label">${esc(t("7 天后剩余事项分布", "Remaining tasks after 7 days"))}</div>
      <div class="chart" role="img" aria-label="${esc(t("未来 7 天剩余事项概率分布", "Probability distribution of remaining tasks after 7 days"))}">${bars}</div>
      <div class="chart-foot"><span>${esc(t("数量越靠左越从容", "Fewer left is calmer"))}</span><span>${esc(t("柱高 = 该未来的概率", "Bar height = probability"))}</span></div>
    </div>
    <div class="mini-stats">
      ${statTile(t("清盘概率", "Clear all"), `${Math.round(f.clearProb * 100)}%`, t("7 天内做完可执行的部分", "Workable board in 7d"))}
      ${statTile(
        t("准时率", "On time"),
        f.onTimeSample > 0 ? `${Math.round(f.onTimeProb * 100)}%` : "—",
        f.onTimeSample > 0
          ? t(`${f.onTimeSample} 项窗口内到期`, `${f.onTimeSample} due inside`)
          : t("窗口内没有到期事项", "Nothing due inside"),
      )}
      ${statTile(
        t("逾期消化", "Overdue digest"),
        f.overdueSample > 0 ? `${Math.round(f.overdueClearProb * 100)}%` : "—",
        f.overdueSample > 0
          ? t(`${f.overdueSample} 项已逾期`, `${f.overdueSample} overdue`)
          : t("没有逾期事项", "Nothing overdue"),
      )}
      ${statTile(
        t("推演容量", "Capacity"),
        `${f.capacityPerDay.toFixed(1)}`,
        f.capacitySource === "weekday"
          ? t("项/天 · 按星期几", "per day · by weekday")
          : f.capacitySource === "history"
            ? t("项/天 · 28 天均值", "per day · 28-day mean")
            : t("项/天 · 历史不足用保守值", "per day · conservative"),
      )}
    </div>
    <p class="engine-note">${esc(
      t(
        `推演引擎：${f.runs} 条时间线 × 泊松容量噪声 × 依赖逐日解锁 · 确定性种子 #${hexSeed(f.seed)}`,
        `Engine: ${f.runs} timelines × Poisson capacity noise × daily dependency unlock · seed #${hexSeed(f.seed)}`,
      ),
    )}<strong>${esc(zh() ? ` · 最宜发力：未来第 ${f.bestDayOffset + 1} 天（预计完成 ${f.bestDayCount.toFixed(1)} 项）` : ` · Peak day: +${f.bestDayOffset + 1}d (${f.bestDayCount.toFixed(1)} expected)`)}</strong></p>
  </div>`;
}

function chainHtml(): string {
  if (!analysis) return "";
  const path = analysis.criticalPath;
  if (path.length > 1) {
    const shown = path.slice(0, 12);
    const nodesHtml = shown
      .map((id, i) => {
        const n = analysis!.nodeById[id];
        if (!n) return "";
        const active = n.id === selectedId;
        const cls = n.role === "singularity" ? " is-sing" : n.role === "critical" ? " is-crit" : "";
        const link =
          i < shown.length - 1
            ? `<span class="chain-link" aria-hidden="true"><i></i><b>→</b></span>`
            : `<span class="chain-finish" aria-hidden="true">✦</span>`;
        return `<button class="chain-node${active ? " active" : ""}${cls}" type="button" data-select="${esc(n.id)}" title="${esc(n.title)}">
            <span class="chain-step">${i + 1}</span>
            <span class="chain-name">${esc(short(n.title, zh() ? 8 : 15))}</span>
            <span class="chain-due">${esc(dueShort(n))}</span>
          </button>${link}`;
      })
      .join("");
    return `<div class="panel chain-panel">
      <div class="panel-head">
        <div>
          <span class="eyebrow">CAUSAL PATH</span>
          <h3>${esc(t("因果链 · 命脉", "Causal Chain"))}</h3>
        </div>
        <span class="head-stamp">${esc(t(`${path.length} 步`, `${path.length} steps`))}</span>
      </div>
      <div class="chain-scroll"><div class="chain-track">${nodesHtml}</div></div>
      <p class="panel-note">${esc(
        t(
          `共 ${analysis.chainCount} 条因果线。沿命脉查看每一步的前置事项，优先处理可以开工的上游事项。`,
          `${analysis.chainCount} dependency links. Work through available prerequisites first.`,
        ),
      )}</p>
      ${analysis.waitingCount > 0 ? `<div class="chain-foot"><span class="pill tone-warn">${esc(t(`另有 ${analysis.waitingCount} 项处于等待状态`, `${analysis.waitingCount} waiting tasks`))}</span></div>` : ""}
    </div>`;
  }
  const top = analysis.nodes.slice(0, 3);
  const rows = top
    .map((n) => {
      const w = Math.max(8, Math.min(100, Math.round((n.score / 145) * 100)));
      const tone = n.role ? ROLE_TONE[n.role] : "neutral";
      return `<button class="mini-star-row${n.id === selectedId ? " active" : ""}" type="button" data-select="${esc(n.id)}">
        <span class="mini-rank tone-${tone}">${n.role === "singularity" ? "✦" : n.role ? "◆" : "·"}</span>
        <span class="mini-main">
          <span class="mini-title">${esc(n.title)}</span>
          <span class="mini-bar"><i class="tone-bg-${tone}" style="--w:${w}"></i></span>
        </span>
        <span class="mini-score mono">${Math.round(n.score)}</span>
      </button>`;
    })
    .join("");
  return `<div class="panel chain-panel">
    <div class="panel-head">
      <div>
        <span class="eyebrow">CAUSAL PATH</span>
        <h3>${esc(t("因果链 · 命脉", "Causal Chain"))}</h3>
      </div>
      <span class="head-stamp">${esc(t("尚无线索", "No threads yet"))}</span>
    </div>
    <div class="no-chain">
      <div class="no-chain-art">${icon("orbit")}</div>
      <p>${esc(
        t(
          "星图里还没有因果连线。在事项详情里添加「前置事项」，这里就会亮起一条流光因果链，并自动算出关键路径。",
          "No causal threads yet. Add prerequisites in a task's details and a glowing chain — plus the critical path — will appear here.",
        ),
      )}</p>
    </div>
    ${top.length ? `<div class="mini-stars"><span class="column-label tone-primary">${esc(t("当前主星序列", "Current main stars"))}</span>${rows}</div>` : ""}
  </div>`;
}

function domainsHtml(): string {
  if (!analysis) return "";
  const folderRows = analysis.folders
    .slice(0, 5)
    .map(
      (f) => `<div class="domain-row">
        <span class="domain-dot" style="background:${esc(folderDotVar(f.color))}"></span>
        <span class="domain-main">
          <span class="domain-head"><strong>${esc(f.name)}</strong><i>${esc(t(`${f.active} 项 · 覆盖 ${f.share}%`, `${f.active} tasks · ${f.share}%`))}${f.overdue ? ` · <b class="alert-text">${esc(t(`逾期 ${f.overdue}`, `${f.overdue} late`))}</b>` : ""}</i></span>
          <span class="energy-bar"><i style="--e:${f.energy}"></i></span>
        </span>
        <span class="energy-num mono">${f.energy}</span>
      </div>`,
    )
    .join("");
  const rhythmBars = analysis.completionDays
    .map((d) => {
      const h = d.count === 0 ? 6 : Math.max(12, Math.round((d.count / analysis!.sparklineMax) * 100));
      return `<div class="rhythm-col${d.today ? " today" : ""}">
        <div class="rhythm-track"><i style="--h:${h}"><b>${d.count || ""}</b></i></div>
        <span>${esc(d.weekday)}</span>
      </div>`;
    })
    .join("");
  const delta = analysis.bounds.recent7 - analysis.bounds.prev7;
  return `<div class="panel domains-panel">
    <div class="panel-head">
      <div>
        <span class="eyebrow">DOMAINS · RHYTHM</span>
        <h3>${esc(t("星域能量与七日星火", "Domains & Seven-Day Sparks"))}</h3>
      </div>
      <span class="head-stamp">${esc(t("能量 = 引力 × 守约", "Energy = gravity × keeping"))}</span>
    </div>
    <div class="domains-grid">
      <div class="domain-side">
        <span class="column-label tone-primary">${esc(t("星域能量", "Domain energy"))}</span>
        <div class="domain-list">${folderRows || `<p class="muted">${esc(t("还没有星域。", "No domains yet."))}</p>`}</div>
      </div>
      <div class="rhythm-side">
        <span class="column-label tone-chart">${esc(t("七日节律", "7-day rhythm"))}</span>
        <div class="rhythm">${rhythmBars}</div>
        <p class="rhythm-note">${esc(
          t(
            `近 7 日完成 ${analysis.bounds.recent7} 项，较前 7 日 ${delta >= 0 ? `+${delta}` : delta}；势头指数 ${analysis.bounds.momentum}。`,
            `${analysis.bounds.recent7} completed in the last 7 days, ${delta >= 0 ? `+${delta}` : delta} vs. the 7 before; momentum ${analysis.bounds.momentum}.`,
          ),
        )}</p>
      </div>
    </div>
  </div>`;
}

function emptyBelowHtml(): string {
  return `<div class="panel empty-panel">
    <div class="empty-planet">${icon("orbit")}</div>
    <div>
      <span class="eyebrow">${esc(t("如何点亮星盘", "HOW TO LIGHT THE ATLAS"))}</span>
      <h3>${esc(t("三步让星盘开始推演", "Three steps to start the forecast"))}</h3>
      <ol class="empty-steps">
        <li><b>01</b><span>${esc(t("在 NextTodo 里添加几件事项，最好带上截止日期。", "Add a few tasks in NextTodo, ideally with due dates."))}</span></li>
        <li><b>02</b><span>${esc(t("在事项详情里给它们加上「前置事项」，形成因果链。", "Add prerequisites in task details to form causal chains."))}</span></li>
        <li><b>03</b><span>${esc(t("回到这里点「重推」，星盘会推演三千种未来。", "Come back and hit Recast: the atlas will simulate 3,000 futures."))}</span></li>
      </ol>
    </div>
  </div>`;
}

function skyFootHtml(): string {
  if (!analysis) return "";
  const legend: [Role, string][] = [
    ["singularity", "奇点"],
    ["critical", "命脉"],
    ["quick", "速战"],
    ["spark", "星火"],
  ];
  return `<div class="legend">${legend
    .map(
      ([role, zhName]) =>
        `<span class="legend-item"><i class="dot dot-${ROLE_TONE[role]}"></i>${esc(zh() ? zhName : roleName(role))}</span>`,
    )
    .join("")}
    <span class="legend-rule">${esc(
      analysis.activeCount > 14
        ? t(`显示 14 颗 / 共 ${analysis.activeCount} 项活跃`, `Showing 14 / ${analysis.activeCount} active`)
        : t(
            `${analysis.activeCount} 项活跃 · ${analysis.chainCount} 条因果线`,
            `${analysis.activeCount} active · ${analysis.chainCount} links`,
          ),
    )}</span>
  </div>`;
}

function renderBelow() {
  const el = document.querySelector<HTMLElement>("#below");
  if (!el) return;
  if (booting && !analysis) {
    el.innerHTML = skeletonBelow();
    return;
  }
  if (loadError) {
    el.innerHTML = "";
    return;
  }
  if (!analysis) {
    el.innerHTML = "";
    return;
  }
  if (analysis.activeCount === 0) {
    el.innerHTML = emptyBelowHtml();
    return;
  }
  el.innerHTML = `${adviceHtml()}
    <div class="grid-two">${futureHtml()}${chainHtml()}</div>
    ${domainsHtml()}`;
}

/* ----------------------------- Footer & signals ----------------------------- */

function reasonText(reason: SyncReason | null): string {
  switch (reason) {
    case "rate_limit":
    case "budget":
      return t("写入频率受限", "write limit reached");
    case "forbidden":
      return t("没有修改权限", "not allowed");
    case "invalid":
      return t("数据格式不被接受", "rejected as invalid");
    case "unsupported":
      return t("这台设备不支持", "not supported on this device");
    case "temporary":
      return t("网络或应用暂时不可用", "temporarily unavailable");
    default:
      return t("暂时无法写入", "could not write");
  }
}

function statusText(): string {
  if (actionStatus) return actionStatus;
  const st = getSyncStatus();
  if (!syncOn) {
    if (st.pending > 0 && (st.phase === "pending" || st.phase === "error")) {
      return t(
        `星标同步已关闭 · 还有 ${st.pending} 项旧标记待清除（${reasonText(st.reason)}）`,
        `Badge sync is off · ${st.pending} old marks left to clear (${reasonText(st.reason)})`,
      );
    }
    return t("星标同步已关闭", "Badge sync is off");
  }
  if (st.phase === "pending") {
    return t(
      `已写入 ${st.badges}/${st.badgeTotal} 个事项星标 · 还有 ${st.pending} 项待同步（${reasonText(st.reason)}），稍后自动重试`,
      `${st.badges}/${st.badgeTotal} task badges written · ${st.pending} pending (${reasonText(st.reason)}), retrying soon`,
    );
  }
  if (st.phase === "error") {
    return t(
      `同步失败：${reasonText(st.reason)} · 已写入 ${st.badges}/${st.badgeTotal} 个事项星标`,
      `Sync failed: ${reasonText(st.reason)} · ${st.badges}/${st.badgeTotal} task badges written`,
    );
  }
  if (st.phase === "syncing") {
    return t("正在同步星标与日历标记…", "Syncing badges and calendar marks…");
  }
  if (st.phase === "synced") {
    return t(
      `已写入 ${st.badges} 个事项星标 · ${st.marks} 天日历标记`,
      `${st.badges} task badges · ${st.marks} calendar marks written`,
    );
  }
  return t("等待同步…", "Waiting to sync…");
}

function refreshStatusNode() {
  const node = document.querySelector<HTMLElement>("#sync-status");
  if (node) node.textContent = statusText();
}

function footerHtml(): string {
  return `<div class="panel footer-card">
    <div class="sync-row">
      <span class="sync-icon tone-primary">${icon("shield")}</span>
      <div class="sync-copy">
        <strong>${esc(t("星标同步", "Signal sync"))}<span class="beta">${esc(t("自动写入", "AUTO"))}</span></strong>
        <p>${esc(
          t(
            "把「奇点 / 命脉 / 速战 / 星火」写到事项上，并在日历标出未来七天的天时、宜冲与破局日。",
            "Writes Singularity / Lifeline / QuickWin / Spark badges onto tasks, and marks the next seven days in the calendar.",
          ),
        )}</p>
      </div>
      <button class="switch${syncOn ? " on" : ""}" id="sync-toggle" type="button" role="switch" aria-checked="${syncOn ? "true" : "false"}" aria-label="${esc(t("星标同步", "Signal sync"))}"><i></i></button>
    </div>
    <div class="sync-status" id="sync-status">${esc(statusText())}</div>
    <div class="foot-actions">
      <button class="ghost-btn" id="filter-toggle" type="button">${icon("orbit")}<span>${esc(t("按天机筛选接下来", "Filter Next by oracle badges"))}</span></button>
    </div>
    <div class="foot-note">
      <span>${esc(t("推演在本机完成。星标、卡片和设置通过 NextTodo 同步。结果仅供参考。", "Forecasts run locally. NextTodo syncs badges, cards and settings. Estimates are for planning only."))}</span>
      <span class="mono">ORACLE ATLAS · v${APP_VERSION}</span>
    </div>
  </div>`;
}

function renderFooter() {
  const el = document.querySelector<HTMLElement>("#footer");
  if (!el) return;
  el.innerHTML = footerHtml();
}

function setActionStatus(text: string, stickyMs = 3200) {
  actionStatus = text;
  const el = document.querySelector<HTMLElement>("#sync-status");
  if (el) el.textContent = text;
  const at = Date.now();
  lastActionAt = at;
  window.setTimeout(() => {
    if (lastActionAt === at) {
      actionStatus = "";
      refreshStatusNode();
    }
  }, stickyMs);
}

/** 只允许一次开关动作在飞：避免连点导致「保存失败却提示成功」或两次清写互相覆盖。 */
let toggling = false;

async function toggleSync() {
  if (toggling) return;
  toggling = true;
  try {
    const next = !syncOn;
    config = { ...(await loadConfig()), sync: next };
    const saved = await saveConfig(config);
    if (!saved) {
      config = { ...config, sync: syncOn };
      renderFooter();
      await toast(t("开关没能保存，稍后再试", "Could not save the switch — try again shortly"));
      return;
    }
    syncOn = next;
    renderFooter();
    // 开关变化要立即生效：跳过等待中的退避马上对一次账。
    await requestSync(true);
    renderFooter();
    const st = getSyncStatus();
    if (st.phase === "error") {
      await toast(t("设置已保存，同步失败", "Saved. Sync failed."));
      return;
    }
    const pendingClear = !next && st.phase !== "synced";
    setActionStatus(
      next
        ? t("星标同步已开启，正在写入天机星标", "Signal sync is on; writing oracle badges")
        : pendingClear
          ? t("星标同步已关闭，旧标记稍后自动清除", "Signal sync is off; old marks will be cleared shortly")
          : t(
              "星标同步已关闭，已清除本插件写入的星标与日历标记",
              "Signal sync is off; badges and marks from this plugin are cleared",
            ),
      3200,
    );
    await toast(
      next
        ? t("星标同步已开启", "Signal sync on")
        : pendingClear
          ? t("星标同步已关闭，旧标记稍后清除", "Signal sync off — old marks will clear shortly")
          : t("星标同步已关闭，已清除星标", "Signal sync off — marks cleared"),
    );
  } catch {
    renderFooter();
    await toast(t("未能读取设置，请重试", "Could not load settings. Retry."));
  } finally {
    toggling = false;
  }
}

async function toast(text: string) {
  try {
    await nt.ui.toast(text);
  } catch {
    /* toast 只是锦上添花 */
  }
}

async function loadLunar() {
  if (!analysis) return;
  const key = `${analysis.today}|${lang}`;
  if (key === lunarCache) return;
  const gen = ++lunarGeneration;
  try {
    const day = await nt.dates.day(analysis.today);
    if (gen !== lunarGeneration) return;
    const parts: string[] = [];
    if (day.lunar?.text) parts.push(`${t("农历", "Lunar")} ${day.lunar.text}`);
    if (day.solarTerm) parts.push(day.solarTerm);
    if (day.festival) parts.push(day.festival);
    lunarLine = parts.join(" · ");
    // 只有成功拿到结果才记缓存：失败之后下次还会重试，而不是永远空着。
    lunarCache = key;
  } catch {
    if (gen === lunarGeneration) lunarLine = "";
  }
}

/* ----------------------------- Data flow ----------------------------- */

function applyMotion() {
  atlas?.setReduceMotion(reduceMotion(config.motion));
}

function applyScene() {
  if (!analysis) return;
  const dark = nt.context.theme.dark;
  if (!atlas) {
    const canvas = document.querySelector<HTMLCanvasElement>("#atlas-canvas");
    const wrap = document.querySelector<HTMLElement>("#sky-wrap");
    if (canvas && wrap) {
      atlas = new AtlasCanvas(canvas, wrap, (id) => {
        selectedId = id;
        renderReading();
        renderBelow();
        renderFinder();
      });
      applyMotion();
    }
  }
  atlas?.setScene(analysis, dark, lang, selectedId);
}

/** 从侧边栏条目点进来时，直接聚焦对应的星。 */
function surfaceTargetId(item: string | undefined): string | null {
  if (!analysis || !item) return null;
  if (item === FOCUS_ITEMS.bottleneck) return analysis.bottleneck?.id ?? null;
  if (item === FOCUS_ITEMS.quick) return analysis.quickWin?.id ?? null;
  if (item === FOCUS_ITEMS.spark) return analysis.spark?.id ?? null;
  return null;
}

let previousItem: string | undefined;

function rebuildAnalysis() {
  if (!data) {
    analysis = null;
    return;
  }
  analysis = analyze(data, lang);
  const fallback = analysis.bottleneck?.id ?? analysis.quickWin?.id ?? analysis.nodes[0]?.id ?? null;
  if (!selectedId || !analysis.nodeById[selectedId]) selectedId = fallback;
}

function paintAll() {
  // 等数据和日历读取完成再处理入口，避免在骨架屏上消耗卡片的跳转请求。
  const item = nt.context.item;
  const navigate = !!analysis && !loadError && !booting && item !== previousItem;
  if (navigate) {
    previousItem = item;
    selectedId = surfaceTargetId(item) ?? selectedId;
  }
  renderHeader();
  renderReading();
  renderBelow();
  const simChip = document.querySelector<HTMLElement>("#sky-sim-chip");
  if (simChip && analysis)
    simChip.textContent = `${analysis.forecast.runs.toLocaleString("en-US")} ${t("条时间线", "timelines")}`;
  const foot = document.querySelector<HTMLElement>("#sky-foot");
  if (foot) foot.innerHTML = skyFootHtml();
  const hint = document.querySelector<HTMLElement>(".sky-hint");
  if (hint) hint.textContent = t("拖动旋转 · 点按星体", "Drag to rotate · Tap a star");
  document.querySelector("#reset-orbit")?.setAttribute("aria-label", t("重置视角", "Reset view"));
  document.querySelector("#atlas-canvas")?.setAttribute("aria-label", t("天机星盘：事项星图", "Oracle Atlas star map"));
  renderFinder();
  renderFooter();
  applyScene();
  if (navigate && item === "future") {
    document.querySelector(".future-panel")?.scrollIntoView();
    // 复用页面时，同一 item 不会再次触发 context。定位后清掉入口，保留当前滚动位置。
    void nt.ui.go("page", { id: "atlas" }).catch(() => {
      // 宿主拒绝导航时保留本次定位，后续重绘仍不抢滚动位置。
    });
  }
}

async function loadData(initial = false) {
  const gen = ++loadGeneration;
  if (initial) {
    booting = true;
    loadError = null;
    renderReading();
    renderBelow();
  }
  try {
    const [next, latest] = await Promise.all([nt.data(), loadConfig()]);
    if (gen !== loadGeneration) return; // 已经有更新的一次加载了
    if (!toggling) {
      config = latest;
      syncOn = config.sync;
      applyMotion();
    }
    data = next;
    rebuildAnalysis();
    await loadLunar();
    if (gen !== loadGeneration) return;
    booting = false;
    loadError = null;
    paintAll();
  } catch (err) {
    if (gen !== loadGeneration) return;
    booting = false;
    loadError = err instanceof Error ? err.message : String(err);
    paintAll();
  }
}

function scheduleReload() {
  if (reloadTimer) window.clearTimeout(reloadTimer);
  reloadTimer = window.setTimeout(() => {
    reloadTimer = undefined;
    void loadData(false);
  }, 220);
}

async function refresh(animated = true) {
  if (busy) return;
  busy = true;
  const gen = ++loadGeneration;
  renderHeader();
  try {
    if (animated && nt.context.can.vibrate) await nt.device.vibrate(6);
  } catch {
    /* 震动只是仪式感 */
  }

  let outcome: "ok" | "stale" | "fail" = "fail";
  try {
    const next = await nt.data();
    if (gen === loadGeneration && next) {
      loadError = null;
      booting = false;
      data = next;
      outcome = "ok";
    } else {
      outcome = data ? "stale" : "fail";
    }
  } catch {
    outcome = data ? "stale" : "fail";
  }

  try {
    if (gen === loadGeneration && data) rebuildAnalysis();
    if (gen === loadGeneration) await loadLunar();
  } finally {
    busy = false; // 无论中间怎么失败，按钮都要恢复可用
  }
  if (gen !== loadGeneration) {
    renderHeader();
    return;
  }

  paintAll();
  if (outcome === "fail") {
    loadError = t(
      "没能读到 NextTodo 的数据，星盘暂时无法推演。",
      "Could not read NextTodo's data, so the atlas cannot recast.",
    );
    renderReading();
    await toast(t("读取失败，稍后再试", "Read failed — try again shortly"));
    return;
  }
  await requestSync(true);
  const btn = document.querySelector<HTMLElement>("#refresh");
  if (btn) btn.classList.remove("spinning");
  await toast(
    outcome === "ok"
      ? t("星盘已重新推演", "The atlas has been recast")
      : t("这次没读到新数据，显示的是上一次的推演结果", "No fresh data this time: showing the previous cast"),
  );
}

async function updateContext() {
  const nextLang: Lang = nt.context.language === "en" ? "en" : "zh";
  const langChanged = nextLang !== lang;
  if (langChanged) {
    lang = nextLang;
    lunarCache = "";
  }
  document.documentElement.lang = lang;
  applyMotion();
  if (!analysis) {
    await loadData(false);
    return;
  }
  if (langChanged) {
    // 星标文案、判词、宜忌都跟语言走，只有切语言才需要重算，且只算一次
    if (data) rebuildAnalysis();
    await loadLunar();
    paintAll();
    return;
  }
  // 主题、布局、日期跨天：只重绘，不重跑 3000 次推演
  paintAll();
}

let filterBusy = false;
/** 用原生筛选把「接下来」收成只显示带天机星标的事项，再点一次还原成原来的筛选。 */
async function toggleBadgeFilter() {
  if (filterBusy || !analysis) return;
  filterBusy = true;
  try {
    const page = "next" as const;
    const prev = await nt.filter.get(page);
    const current = prev ?? {};
    const plugin = String(nt.context.plugin ?? "oracle-atlas");
    const mine = current.badges?.[plugin];
    if (mine && mine.length) {
      const badges = { ...current.badges };
      delete badges[plugin];
      const next = { ...current };
      if (Object.keys(badges).length) next.badges = badges;
      else delete next.badges;
      await nt.filter.set(page, next);
      await toast(t("已撤销天机筛选", "Oracle filter removed"));
    } else {
      const texts = [...new Set((await nt.badges.list()).map((entry) => entry.badge.text))];
      if (!syncOn || !texts.length) {
        await toast(t("请先开启星标同步，等星标写入后再筛选", "Turn on signal sync and wait for badges first"));
        return;
      }
      await nt.filter.set(page, { ...current, badges: { ...(current.badges ?? {}), [plugin]: texts } });
      await toast(t("「接下来」只显示带天机星标的事项", "Next now shows only tasks with oracle badges"));
    }
  } catch {
    await toast(t("这台设备不支持筛选联动", "Filtering is not available on this device"));
  } finally {
    filterBusy = false;
  }
}

let category = "all";
let page = 0;
const pageSize = 12;

function renderFinder() {
  const finder = document.querySelector<HTMLDetailsElement>("#finder")!;
  finder.hidden = !analysis?.activeCount;
  if (!analysis || !analysis.activeCount) return;
  const input = finder.querySelector<HTMLInputElement>("input")!;
  const label = t("查找事项或星域", "Find a task or folder");
  input.placeholder = label;
  input.setAttribute("aria-label", label);
  finder.querySelector("#finder-label")!.textContent = t("全部星体", "All stars") + " · " + analysis.activeCount;
  if (!finder.open) return;
  const filters = [
    ["all", t("全部", "All")],
    ["ready", t("可开工", "Ready")],
    ["waiting", t("等待", "Waiting")],
    ["paused", t("暂停", "Paused")],
  ];
  finder.querySelector("#finder-types")!.innerHTML = filters
    .map(
      ([value, text]) =>
        `<button type="button" data-category="${value}" aria-pressed="${category === value}">${text}</button>`,
    )
    .join("");
  const query = input.value.trim().toLowerCase();
  const matches = analysis.nodes.filter(
    (n) =>
      (category === "all" || category === (n.paused ? "paused" : n.actionable ? "ready" : "waiting")) &&
      (!query || (n.title + " " + n.folderName).toLowerCase().includes(query)),
  );
  const pages = Math.ceil(matches.length / pageSize);
  page = Math.max(0, Math.min(page, pages - 1));
  const results = finder.querySelector<HTMLElement>("#matches")!;
  results.innerHTML = matches.length
    ? matches
        .slice(page * pageSize, (page + 1) * pageSize)
        .map(
          (n) =>
            `<button type="button" data-select="${esc(n.id)}" class="match" aria-pressed="${n.id === selectedId}">
      <i class="dot dot-${n.role ? ROLE_TONE[n.role] : "neutral"}"></i>
      <span>${esc(n.title)}<small>${esc(n.folderName)} · ${esc(dueLabel(n))}</small></span>
      <small>${n.paused ? t("暂停", "Paused") : n.actionable ? t("可开工", "Ready") : t("等待", "Waiting")}</small>
    </button>`,
        )
        .join("")
    : `<p class="muted">${t("没有匹配的事项", "No matching tasks")}</p>`;
  if (pages > 1)
    results.insertAdjacentHTML(
      "beforeend",
      `<div class="finder-pages">
    <button data-step="-1" ${page === 0 ? "disabled" : ""}>${t("上一页", "Previous")}</button>
    <span>${page + 1} / ${pages}</span>
    <button data-step="1" ${page === pages - 1 ? "disabled" : ""}>${t("下一页", "Next")}</button>
  </div>`,
    );
}

function bindEvents() {
  const finder = document.querySelector<HTMLDetailsElement>("#finder")!;
  finder.addEventListener("toggle", renderFinder);
  finder.querySelector("input")!.addEventListener("input", () => {
    page = 0;
    renderFinder();
  });
  finder.addEventListener("click", (ev) => {
    const button = (ev.target as HTMLElement).closest("button");
    if (!button) return;
    if (button.dataset.category) {
      category = button.dataset.category;
      page = 0;
      renderFinder();
    } else if (button.dataset.step) {
      page += Number(button.dataset.step);
      renderFinder();
      finder.scrollIntoView({ block: "start" });
    } else if (button.dataset.select) finder.open = false;
  });
  app.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    const openEl = target.closest<HTMLElement>("[data-open]");
    if (openEl) {
      const id = openEl.dataset.open;
      if (id) {
        void nt.ui.open(id);
        return;
      }
    }
    const selectEl = target.closest<HTMLElement>("[data-select]");
    if (selectEl) {
      const id = selectEl.dataset.select;
      if (id && analysis?.nodeById[id]) {
        selectedId = id;
        atlas?.setSelected(id);
        renderReading();
        renderBelow();
        if (nt.context.layout === "narrow" || window.innerWidth < 880) {
          document
            .querySelector<HTMLElement>("#reading")
            ?.scrollIntoView({ behavior: reduceMotion(config.motion) ? "auto" : "smooth", block: "start" });
        } else {
          document
            .querySelector<HTMLElement>("#hero")
            ?.scrollIntoView({ behavior: reduceMotion(config.motion) ? "auto" : "smooth", block: "center" });
        }
      }
      return;
    }
    if (target.closest("#refresh")) {
      void refresh();
      return;
    }
    if (target.closest("#reset-orbit")) {
      atlas?.resetView();
      return;
    }
    if (target.closest("#sync-toggle")) {
      void toggleSync();
      return;
    }
    if (target.closest("#filter-toggle")) {
      void toggleBadgeFilter();
      return;
    }
    if (target.closest("#retry")) {
      void loadData(true);
      return;
    }
  });

  window.addEventListener("keydown", (ev) => {
    if (!atlas || (ev.target as HTMLElement)?.matches?.("input, textarea")) return;
    if (ev.key === "ArrowLeft") atlas.rotateBy(-0.14);
    if (ev.key === "ArrowRight") atlas.rotateBy(0.14);
  });
}

async function boot() {
  document.documentElement.lang = lang;
  app.innerHTML = shellHtml();
  renderHeader();
  renderReading();
  renderBelow();
  renderFooter();
  bindEvents();
  onSyncStatus(() => refreshStatusNode());
  nt.on("context", () => {
    void updateContext();
  });
  await loadData(true);
  nt.on("data", scheduleReload);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      scheduleReload();
      void requestSync();
    }
  });
  window.addEventListener("online", () => {
    void requestSync();
  });
  // 页面一直开着跨过午夜时，日历标记的「今天起七天」窗口需要重算并重新对账。
  dayTimer = window.setInterval(() => {
    const day = localDay();
    if (day === lastDay) {
      const time = new Date().toTimeString().slice(0, 5);
      if (
        analysis?.nodes.some(
          (n) => n.task.start === day && n.task.start_time && n.task.start_time <= time && n.task.start_time > lastTime,
        )
      )
        scheduleReload();
      lastTime = time;
      return;
    }
    lastTime = "00:00";
    lastDay = day;
    scheduleReload();
    void requestSync();
  }, 60_000);
  window.addEventListener("pagehide", () => {
    if (dayTimer !== undefined) window.clearInterval(dayTimer);
    dayTimer = undefined;
    if (reloadTimer !== undefined) window.clearTimeout(reloadTimer);
    reloadTimer = undefined;
    // 页面走了就把在途的同步作废，回来再重新对账；星图实例一起销毁，避免后台偷偷跑渲染。
    stopTimers();
    atlas?.destroy();
    atlas = null;
  });
  void requestSync();
}

void boot();
