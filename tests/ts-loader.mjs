// 测试专用解析钩子：src/ 里的相对导入不带扩展名（由 Vite 在构建时解析），
// Node 直接跑 .ts 源码时用这里补上 .ts / .tsx / index.ts。
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL &&
      /\.tsx?$/.test(context.parentURL)
    ) {
      for (const suffix of [".ts", ".tsx", "/index.ts"]) {
        try {
          const candidate = new URL(specifier + suffix, context.parentURL);
          if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
        } catch {
          /* 非法候选路径直接跳过 */
        }
      }
    }
    return nextResolve(specifier, context);
  },
});