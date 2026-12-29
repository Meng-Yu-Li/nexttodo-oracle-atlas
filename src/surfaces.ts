import type { Card, SidebarContent, SidebarItem } from "@nexttodo/plugin";
import type { Analysis, AtlasNode } from "./core";
import { HAS_SHORTCUT, type OracleConfig } from "./config";

export const FOCUS_ITEMS = { bottleneck: "bottleneck", quick: "quick", spark: "spark" } as const;

function clip(text: string, max: number) {
  const chars = Array.from(text.replace(/\s+/g, " ").trim());
  return chars.length <= max ? chars.join("") : chars.slice(0, max - 1).join("") + "…";
}

function sidebarFor(a: Analysis): SidebarContent {
  const zh = a.lang === "zh";
  const items: SidebarItem[] = [];
  function add(id: string, label: string, node: AtlasNode | null, icon: SidebarItem["icon"]) {
    if (!node) return;
    const days = node.dueOffset;
    items.push({
      id,
      title: clip(label + " · " + node.title, 30),
      icon,
      ...(days === null
        ? {}
        : { value: clip(days === 0 ? (zh ? "今天" : "Today") : String(days) + (zh ? "天" : "d"), 12) }),
      ...(days !== null && days < 0 ? { color: "red" as const } : {}),
    });
  }
  add(FOCUS_ITEMS.bottleneck, zh ? "奇点" : "Singular", a.bottleneck, "star");
  add(FOCUS_ITEMS.quick, zh ? "速战" : "Quick", a.quickWin, "target");
  add(FOCUS_ITEMS.spark, zh ? "星火" : "Spark", a.spark, "flag");
  return { value: (zh ? "天命 " : "Fate ") + a.destiny, items };
}

export function cardsFor(a: Analysis): Record<string, Card> {
  const zh = a.lang === "zh";
  const f = a.forecast;
  const probability = Math.round(f.clearProb * 100) + "%";
  const remaining = f.expectedRemaining.toFixed(1);
  const score = (zh ? "天命 " : "Fate ") + a.destiny;
  const stats = zh
    ? `可开工 ${a.actionableCount} · 今日截止 ${a.dueTodayCount} · 逾期 ${a.overdueCount}`
    : `${a.actionableCount} ready · ${a.dueTodayCount} due · ${a.overdueCount} late`;
  const link = HAS_SHORTCUT ? 'data-shortcut="today"' : 'data-open="atlas"';
  const max = Math.max(0.01, ...f.dailyDone);
  const bars = f.dailyDone.map((n) => `<i><b style="height:${Math.round((100 * n) / max)}%"></b></i>`).join("");
  const forecast = zh
    ? `七天清盘概率 ${probability}，预计剩余 ${remaining} 项。`
    : `${probability} chance to clear in 7 days. ${remaining} tasks expected to remain.`;
  // Keep titles out of the HTML, including on the lock screen. Text is the host's accessible fallback.
  return {
    oracle: {
      title: zh ? "今日天机" : "Today’s oracle",
      value: score,
      text: clip(stats + " · " + a.omen, 200),
      html: `<div class="oa" ${link}><div class="oa-top"><strong>✦ ${a.weatherLabel}</strong><b>${score}</b></div><div class="oa-sub">${stats}</div></div>`,
    },
    future: {
      title: zh ? "三千种未来" : "Seven-day forecast",
      text: forecast,
      value: probability,
      progress: f.clearProb,
      html: `<div class="oa" data-open="atlas" data-item="future"><div class="oa-top"><strong>${zh ? "七天清盘" : "Clear in 7d"} ${probability}</strong><span class="oa-bars">${bars}</span></div><div class="oa-sub">${zh ? "预计剩余 " + remaining + " 项" : remaining + " left on average"}</div></div>`,
    },
  };
}

// The host may reorder fields, normalize markup or inject optional values.
// Compare the actual payload by fields, with object key order ignored.
function stable(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((key) => [key, v[key]]),
        )
      : v,
  );
}

export async function reconcileSurfaces(
  a: Analysis | null,
  config: OracleConfig,
  write: (op: () => Promise<void>) => Promise<void>,
) {
  if (nt.sidebar?.get) {
    const desired = config.sidebar && a?.state === "live" ? sidebarFor(a) : null;
    if (stable((await nt.sidebar.get("atlas")) ?? null) !== stable(desired)) {
      await write(() => nt.sidebar.set("atlas", desired));
    }
  }
  if (!nt.cards?.list) return;
  const cards = config.cards && a?.state === "live" ? cardsFor(a) : {};
  const actual = new Map((await nt.cards.list()).map((x) => [x.name, x.card]));
  const ops: Record<string, Card | null> = {};
  for (const name of ["oracle", "future"]) {
    const desired = cards[name] ?? null;
    if (stable(actual.get(name) ?? null) !== stable(desired)) ops[name] = desired;
  }
  if (Object.keys(ops).length) await write(() => nt.cards.set(ops));
}
