import type { Lang } from "./types";

const DAY_MS = 86_400_000;
const WEEKDAY_ZH = ["日", "一", "二", "三", "四", "五", "六"];
const WEEKDAY_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAY_EN_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function localDay(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function dayParts(day: string): [number, number, number] {
  const [y, m, d] = day.split("-").map(Number);
  return [y || 1970, (m || 1) - 1, d || 1];
}

export function dayTime(day: string): number {
  const [y, m, d] = dayParts(day);
  return new Date(y, m, d).getTime();
}

export function addDays(day: string, delta: number): string {
  const [y, m, d] = dayParts(day);
  return localDay(new Date(y, m, d + delta));
}

export function diffDays(a: string, b: string): number {
  return Math.round((dayTime(a) - dayTime(b)) / DAY_MS);
}

/** 0 = 周日 … 6 = 周六。 */
export function weekdayIndex(day: string): number {
  const [y, m, d] = dayParts(day);
  return new Date(y, m, d).getDay();
}

export function weekdayName(day: string, lang: Lang, short = false): string {
  const w = weekdayIndex(day);
  if (lang === "zh") return short ? WEEKDAY_ZH[w]! : `周${WEEKDAY_ZH[w]}`;
  return short ? WEEKDAY_EN_SHORT[w]! : WEEKDAY_EN[w]!;
}

/** FNV-1a，稳定、跨设备一致，用来做指纹而不是密码学哈希。 */
export function hashString(text: string): number {
  let h = 2_166_136_261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16_777_619);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function poisson(lambda: number, rng: () => number): number {
  if (lambda <= 0) return 0;
  const limit = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rng();
  } while (p > limit && k < 32);
  return k - 1;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

export function shorten(text: string, max: number): string {
  const chars = Array.from(text.trim());
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : chars.join("");
}

export function dayOfValue(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return localDay(new Date(value));
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return null;
}

export function daysBetweenWeeks(recent: number, prev: number): number {
  return clamp((recent - prev) / Math.max(3, prev + 3), -1, 1);
}