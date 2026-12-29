import type { Lang } from "./core";

/** 插件版本：写进 plugin.json 与本地"已完成全量扫描"的版本号里。 */
import manifest from "../plugin.json" with { type: "json" };
export const APP_VERSION = manifest.version;
export const HAS_SHORTCUT = "shortcuts" in manifest;

/** 配置键；1.x 里只有 { sync }，2 版加上界面开关。 */
export const STORE_CONFIG = "oa.config";
/** 记录哪一版做过一次 ±3650 天的日历全扫。 */
export const STORE_SWEEP = "oa.sweep";

export type MotionMode = "system" | "full" | "reduced";

export interface OracleConfig {
  version: 2;
  /** 是否把星标与日历标记写回 NextTodo。 */
  sync: boolean;
  /** 是否把一句话摘要与条目写到侧边栏。 */
  sidebar: boolean;
  /** 是否暴露插件卡片。 */
  cards: boolean;
  /** 动效：跟随系统 / 全开 / 全关。 */
  motion: MotionMode;
  /** 写回星标时用哪种语言；未设置时取设备语言，首次写入后固化，避免多设备互相覆盖。 */
  syncLang?: Lang;
}

export const DEFAULT_CONFIG: OracleConfig = {
  version: 2,
  sync: false,
  sidebar: true,
  cards: true,
  motion: "system",
};

const MOTION_MODES: MotionMode[] = ["system", "full", "reduced"];

/** 把任意历史形态的 oa.config 归一成当前结构，缺的字段用默认值补。 */
export function normalizeConfig(raw: unknown): OracleConfig {
  const out: OracleConfig = { ...DEFAULT_CONFIG };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const value = raw as Record<string, unknown>;
  if (typeof value.sync === "boolean") out.sync = value.sync;
  if (typeof value.sidebar === "boolean") out.sidebar = value.sidebar;
  if (typeof value.cards === "boolean") out.cards = value.cards;
  if (typeof value.motion === "string" && MOTION_MODES.includes(value.motion as MotionMode))
    out.motion = value.motion as MotionMode;
  if (value.syncLang === "zh" || value.syncLang === "en") out.syncLang = value.syncLang;
  return out;
}

/** 减少动效的最终判定：用户显式选择优先于系统主题设置。 */
export function reduceMotion(mode: MotionMode): boolean {
  if (mode === "reduced") return true;
  if (mode === "full") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export async function loadConfig(): Promise<OracleConfig> {
  return normalizeConfig(await nt.storage.get(STORE_CONFIG));
}

export async function saveConfig(config: OracleConfig): Promise<boolean> {
  try {
    await nt.storage.set(STORE_CONFIG, {
      ...config,
      syncLang: config.syncLang ?? (nt.context.language === "en" ? "en" : "zh"),
    } as unknown as Parameters<typeof nt.storage.set>[1]);
    return true;
  } catch {
    return false;
  }
}
