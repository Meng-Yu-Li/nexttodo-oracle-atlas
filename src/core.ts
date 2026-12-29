/**
 * 天机星盘的核心算法入口。
 *
 * 1.2.0 时代这里是一个 980 行的单文件；现在按职责拆到 core/ 下：
 *   dates.ts    日期、哈希、随机数
 *   graph.ts    依赖图（强连通分量、拓扑序、上下游计数、最长未完成链）
 *   forecast.ts 产能模型与蒙特卡洛推演
 *   scoring.ts  紧迫度、节律、负荷、气运、天象
 *   reading.ts  判词、宜忌、日历标记、星域、Agent 读数
 *   analyze.ts  把以上拼成一份 Analysis
 * 本文件只做转发，外部模块继续从 "./core" 导入即可。
 */

export * from "./core/types";
export { addDays, clamp, dayParts, dayTime, diffDays, hashString, localDay, weekdayIndex, weekdayName } from "./core/dates";
export { analyze, readingForAgent, roleLabels } from "./core/analyze";
