// 天机星盘 · 浏览器回归测试：用真实 Chromium 加载构建产物，注入模拟的 NextTodo 环境
// 运行：npm run build && npm run test:browser
// 无系统 Chromium 时会自动尝试 @sparticuz/chromium；也可用 CHROME=/path/to/chrome 指定。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const COMPAT = process.argv.includes("--compat");
const PLUGIN_DIR = path.join(ROOT, COMPAT ? "dist/compat/dist/plugin" : "dist/plugin");
const PAGE_URL = pathToFileURL(path.join(PLUGIN_DIR, "index.html")).href;
const OUT_DIR = path.join(__dirname, "out", COMPAT ? "compat" : "");

async function resolveExecutable() {
  const candidates = [];
  if (process.env.CHROME) candidates.push(process.env.CHROME);
  try {
    // @sparticuz/chromium 是 ESM 包，要通过动态 import 取；首次会把无头 Chromium 解压到临时目录
    const mod = await import("@sparticuz/chromium");
    const p = await mod.default.executablePath();
    if (p) candidates.push(p);
  } catch {
    /* 没装或下载失败就退回系统浏览器 */
  }
  candidates.push(
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/usr/local/bin/chromium",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  );
  return candidates.find((p) => p && fs.existsSync(p));
}

async function launch() {
  const { chromium } = require("playwright-core");
  const executablePath = await resolveExecutable();
  return chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
}

/* 注入到页面里的 NextTodo 模拟环境：只实现本插件实际调用的 API */
function installMock({ item, delayCalendar = false } = {}) {
  // 真实宿主会注入 NextTodo 主题 CSS 变量；这里补一套深色主题，让画布和页面按真实观感渲染
  const css = `:root{
    --nt-font:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
    --nt-surface-low:#0f1a15;--nt-surface-container:#17261f;--nt-surface-high:#203329;--nt-surface:#0f1a15;
    --nt-text:#ece8da;--nt-text-variant:#a7b3a6;--nt-outline:#5b6b60;--nt-outline-variant:#32443a;
    --nt-primary:#e7c97f;--nt-on-primary:#1c1a10;--nt-primary-container:#3a321d;
    --nt-inverse-primary:#8fc09b;--nt-inverse-surface:#e9e4d2;--nt-on-inverse-surface:#17261f;--nt-selection:#ece8da;
    --nt-chart-2:#79b8d9;--nt-chart-3:#d98a7c;--nt-chart-4:#b08fd9;--nt-chart-5:#7fd9bd;--nt-group:#1e2f26;
    --nt-error:#ee6a61;--nt-warn:#e2a650;--nt-radius:14px;--nt-radius-small:8px;
  }
  body{margin:0;background:var(--nt-surface-low);color:var(--nt-text);font-family:var(--nt-font);}`;
  const injectTheme = () => {
    const host = document.head || document.documentElement;
    if (!host) return false;
    const style = document.createElement("style");
    style.id = "mock-nt-theme";
    style.textContent = css;
    host.appendChild(style);
    return true;
  };
  if (!injectTheme()) {
    const obs = new MutationObserver(() => {
      if (injectTheme()) obs.disconnect();
    });
    obs.observe(document, { childList: true, subtree: true });
  }

  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const iso = (offset) => {
    const t = new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset);
    return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
  };
  const task = (id, title, status, extra = {}) => ({
    id,
    number: 0,
    folder_id: null,
    title,
    description: "",
    status,
    done_at: null,
    dropped: false,
    start: null,
    due: null,
    sort_key: id,
    assignees: [],
    tags: [],
    created_at: Date.now() - 10 * 86400000,
    updated_at: Date.now() - 3600000,
    ...extra,
  });
  const state = {
    lang: "zh",
    layout: "wide",
    config: {},
    badges: {},
    marks: {},
    badgeWrites: 0,
    markWrites: 0,
    dataCalls: 0,
    failData: null,
    failBadgeCode: null,
    toasts: [],
    opened: [],
    sidebar: {},
    cards: {},
    filter: null,
    handlers: {},
    data: {
      user: { id: "u1", name: "测试" },
      folders: [
        { id: "f1", name: "毕业设计", color: "blue" },
        { id: "f2", name: "生活", color: "green" },
      ],
      tasks: [
        task("t1", "毕业设计开题", "ready", { folder_id: "f1", due: { date: iso(2) } }),
        task("t2", "文献综述", "waiting", { folder_id: "f1", due: { date: iso(5) } }),
        task("t3", "实验方案", "ready", { folder_id: "f1", due: { date: iso(8) } }),
        task("t4", "买猫粮", "ready", { due: { date: iso(0) }, tags: ["急"] }),
        task("t6", "还信用卡", "ready", { folder_id: "f2", due: { date: iso(-3) } }),
      ],
      dependencies: [
        { before: "t1", after: "t2" },
        { before: "t2", after: "t3" },
      ],
      completions: [],
      shares: [],
      people: [],
      attachments: [],
    },
    task,
    iso,
  };
  // 写回默认关闭，浏览器回归里先替用户打开
  state.config["oa.config"] = { version: 2, sync: true, sidebar: true, cards: true, motion: "system" };
  window.__mock = state;

  window.nt = {
    context: {
      plugin: "oracle-atlas",
      item,
      get language() {
        return state.lang;
      },
      get layout() {
        return state.layout;
      },
      theme: {
        get dark() {
          return true;
        },
      },
      can: { vibrate: true },
    },
    sidebar: {
      get: async (name) => state.sidebar[name] ?? null,
      set: async (pagename, content) => {
        if (content === null) delete state.sidebar[pagename];
        else state.sidebar[pagename] = content;
      },
    },
    cards: {
      // 支持 set(name, card) 与 set({ 多条 }) 两种调用
      set: async (name, card) => {
        const ops = typeof name === "object" && name !== null ? name : { [name]: card };
        for (const [key, value] of Object.entries(ops)) {
          if (value === null) delete state.cards[key];
          else state.cards[key] = value;
        }
      },
      list: async () => Object.entries(state.cards).map(([name, card]) => ({ name, card })),
    },
    filter: {
      get: async (pagename) => (state.filter && state.filter.page === pagename ? state.filter.rule : null),
      set: async (pagename, rule) => {
        if (rule === null) state.filter = null;
        else state.filter = { page: pagename, rule };
      },
    },
    data: async () => {
      state.dataCalls++;
      if (state.failData) throw new Error(state.failData);
      return JSON.parse(JSON.stringify(state.data));
    },
    storage: {
      get: async (key) => JSON.parse(JSON.stringify(state.config[key] ?? null)),
      set: async (key, value) => {
        state.config[key] = JSON.parse(JSON.stringify(value));
        return true;
      },
    },
    badges: {
      list: async () => Object.entries(state.badges).map(([taskId, badge]) => ({ task: taskId, badge })),
      set: async (ops) => {
        if (state.failBadgeCode) {
          const code = state.failBadgeCode;
          state.failBadgeCode = null;
          throw Object.assign(new Error(code), { code });
        }
        state.badgeWrites++;
        for (const [id, badge] of Object.entries(ops)) {
          if (badge === null) delete state.badges[id];
          else state.badges[id] = JSON.parse(JSON.stringify(badge));
        }
      },
    },
    marks: {
      list: async (from, to) =>
        Object.entries(state.marks)
          .filter(([day]) => day >= from && day <= to)
          .map(([day, mark]) => ({ day, mark })),
      set: async (ops) => {
        state.markWrites++;
        for (const [day, mark] of Object.entries(ops)) {
          if (mark === null) delete state.marks[day];
          else state.marks[day] = JSON.parse(JSON.stringify(mark));
        }
      },
    },
    dates: {
      day: async (day) => {
        // 让首次渲染跨过一帧，模拟日历数据晚于卡片参数返回。
        if (delayCalendar) await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return { date: day, lunar: { text: "冬月十六" }, solarTerm: null, festival: null };
      },
    },
    actions: {
      handle: (id, cb) => {
        state.handlers[id] = cb;
      },
    },
    on: (ev, cb) => {
      state.handlers[ev] = cb;
    },
    ui: {
      go: async (target, options) => {
        if (target !== "page" || options.id !== "atlas") throw Error("Unexpected navigation");
        state.openAtlas(options.item);
      },
      toast: async (msg) => {
        state.toasts.push(String(msg));
      },
      open: async (id) => {
        state.opened.push(String(id));
      },
    },
    device: { vibrate: async () => true },
  };
  // Windows 复用已打开的页面。入口没变时，第二次点同一卡片不会触发 context。
  state.openAtlas = (item) => {
    if (window.nt.context.item === item) return;
    window.nt.context.item = item;
    state.handlers.context?.(window.nt.context);
  };
}

const state = (page, fn, arg) => page.evaluate(fn, arg);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function checkCardLinks(browser, page, errors) {
  const links = await page.evaluate(() => {
    const target = (card) => {
      const template = document.createElement("template");
      template.innerHTML = card.html;
      return { ...template.content.firstElementChild.dataset };
    };
    return { today: target(__mock.cards.oracle), future: target(__mock.cards.future) };
  });
  const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "plugin.json"), "utf8"));
  assert.equal(manifest.api, COMPAT ? "1.7" : "1.10");
  assert.deepEqual(links.today, COMPAT ? { open: "atlas" } : { shortcut: "today" });
  assert.equal(links.future.open, "atlas");
  assert.equal(links.future.item, "future");
  const shortcut = manifest.shortcuts?.find((x) => x.id === links.today.shortcut);
  if (COMPAT) assert.equal(manifest.shortcuts, undefined);
  else assert(shortcut, "今日天机应指向清单里声明的快捷入口");
  const atlas = manifest.pages.find((x) => x.id === links.future.open);
  assert(atlas, "卡片应指向清单里声明的页面");
  const cold = await browser.newPage({ viewport: { width: 360, height: 720 } });
  cold.on("pageerror", (error) => errors.push(String(error)));
  await cold.addInitScript(installMock, { item: links.future.item, delayCalendar: true });
  await cold.goto(new URL(atlas.file, PAGE_URL).href);
  const forecast = cold.locator(".future-panel h3");
  await forecast.waitFor();
  const inView = () =>
    forecast.evaluate((el) => {
      const bounds = el.getBoundingClientRect();
      return bounds.top >= 0 && bounds.bottom <= innerHeight;
    });
  assert(await inView(), "从卡片首次打开，日历延迟返回后也应定位到七天推演");
  await cold.evaluate(() => {
    scrollTo(0, 0);
    __mock.handlers.context();
  });
  await cold.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await cold.evaluate(() => scrollY), 0, "主题重绘不应再次抢走滚动位置");
  await cold.evaluate((item) => __mock.openAtlas(item), links.future.item);
  await cold.evaluate(() => new Promise(requestAnimationFrame));
  assert(await inView(), "滚回页首后再点同一张卡片也应定位到推演区");
  const reads = await cold.evaluate(() => {
    scrollTo(0, 0);
    __mock.handlers.data();
    return __mock.dataCalls;
  });
  await cold.waitForFunction((before) => __mock.dataCalls > before, reads);
  await cold.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await cold.evaluate(() => scrollY), 0, "数据更新不应再次抢走滚动位置");
  await cold.evaluate((item) => {
    __mock.openAtlas("quick");
    nt.ui.go = async () => {
      throw Error("unsupported");
    };
    __mock.openAtlas(item);
  }, links.future.item);
  await cold.evaluate(() => new Promise(requestAnimationFrame));
  assert(await inView(), "从其他入口打开后，即使宿主拒绝清除入口也应完成本次定位");
  await cold.evaluate(() => {
    scrollTo(0, 0);
    __mock.handlers.context();
  });
  assert.equal(await cold.evaluate(() => scrollY), 0, "清除入口失败后重绘也不应重复定位");
  await checkCardSizes(cold);
  await cold.close();
  return shortcut ? new URL(shortcut.file, PAGE_URL).href : null;
}

async function checkCardSizes(page) {
  await page.waitForFunction(() => __mock.cards.future && __mock.cards.oracle);
  await page.addStyleTag({ path: path.join(PLUGIN_DIR, "cards.css") });
  await page.evaluate(() => {
    const container = document.createElement("div");
    container.id = "widget";
    container.style.cssText = "position:fixed;inset:0;container-type:inline-size";
    document.body.append(container);
  });
  for (const [width, height] of [
    [144, 40],
    [180, 84],
    [320, 96],
  ]) {
    await page.setViewportSize({ width, height });
    for (const name of ["oracle", "future"]) {
      const layout = await page.evaluate((name) => {
        const widget = document.querySelector("#widget");
        widget.innerHTML = __mock.cards[name].html;
        const visible = (selector) => !!widget.querySelector(selector)?.offsetHeight;
        return {
          fits: widget.scrollWidth <= innerWidth && widget.scrollHeight <= innerHeight,
          top: visible(".oa-top"),
          details: visible(".oa-sub"),
          bars: visible(".oa-bars"),
        };
      }, name);
      assert.deepEqual(
        layout,
        {
          fits: true,
          top: true,
          details: height > 48,
          bars: name === "future" && width > 180,
        },
        name + " 卡片 " + width + " × " + height,
      );
    }
  }
}

async function checkShortcut(page, url) {
  await page.goto(url);
  const rows = page.locator("nt-row");
  await rows.first().waitFor();
  const ids = await rows.evaluateAll((els) =>
    els.map((el) => __mock.data.tasks.find((t) => t.title === el.firstChild.textContent)?.id),
  );
  assert.deepEqual([...ids].sort(), ["t1", "t4", "t6"], "排除等待和前置未完成的事项");
  for (let i = 0; i < ids.length; i++) await rows.nth(i).click();
  assert.deepEqual(await page.evaluate(() => __mock.opened), ids, "每行打开对应的原事项");
  const midnight = await page.evaluate(async () => {
    const m = __mock;
    m.data.tasks = [
      m.task("paused", "暂停", "paused"),
      m.task("waiting", "等待", "waiting"),
      m.task("tomorrow", "明天开工", "ready", { start: m.iso(1) }),
    ];
    m.data.dependencies = [];
    await m.handlers.data();
    return new Date(m.iso(1) + "T00:01:00").getTime();
  });
  assert.equal(await rows.count(), 0);
  await page.clock.setFixedTime(midnight);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForFunction(() => document.querySelector("nt-row")?.firstChild.textContent === "明天开工", null, {
    timeout: 3000,
  });
  assert.equal(await rows.count(), 1);
  await rows.first().click();
  assert.equal(await page.evaluate(() => __mock.opened.at(-1)), "tomorrow");
}

async function checkBackground(page) {
  await page.goto(new URL("background.html", PAGE_URL).href);
  await page.waitForFunction(() => __mock.cards.oracle && __mock.handlers["card.refresh"]);
  const nextDay = await page.evaluate(() => __mock.iso(1));
  await page.clock.setFixedTime(new Date(nextDay + "T00:02:00"));
  const result = await page.evaluate(async () => {
    await __mock.handlers["card.refresh"]();
    const reading = await __mock.handlers.reading();
    return { date: reading.date, text: __mock.cards.oracle.text, days: Object.keys(__mock.marks) };
  });
  assert.equal(result.date, nextDay);
  assert.match(result.text, /今日截止 0 · 逾期 2/);
  assert(result.days.length && result.days.every((day) => day >= nextDay), "午夜刷新后移除昨天的标记");
}

async function checkSettingsSync(page) {
  await page.goto(new URL("settings.html", PAGE_URL).href);
  await page.waitForSelector("[data-toggle]", { state: "attached" });
  await page.evaluate(() => {
    const m = __mock;
    // 其他设备先改动效，正保存卡片开关时又有左栏开关变动。
    m.config["oa.config"].motion = "reduced";
    const save = nt.storage.set;
    nt.storage.set = async (key, value) => {
      await save(key, value);
      if (key === "oa.config") {
        m.config[key].sidebar = false;
        await m.handlers.data();
      }
    };
    document.querySelector('[data-toggle="cards"]').dispatchEvent(new Event("change"));
  });
  await page.waitForFunction(() => !document.querySelector("#app").inert);
  assert.equal(await page.locator("nt-segmented").getAttribute("value"), "reduced");
  assert.deepEqual(
    await page.evaluate(() =>
      Object.keys(__mock.config["oa.config"])
        .filter((key) => __mock.config["oa.config"][key] === false)
        .sort(),
    ),
    ["cards", "sidebar"],
  );
  assert.deepEqual(
    await page.locator("[data-toggle][checked]").evaluateAll((els) => els.map((el) => el.dataset.toggle)),
    ["sync"],
    "保存期间收到的其他设备设置也应显示出来",
  );
}

(async () => {
  assert(
    fs.existsSync(path.join(PLUGIN_DIR, "index.html")),
    COMPAT ? "请先运行 npm run build:compat" : "请先运行 npm run build",
  );
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("console", (msg) => {
    if (msg.type() === "error") pageErrors.push(msg.text());
  });

  await page.addInitScript(installMock);
  await page.goto(PAGE_URL);
  await page.waitForSelector("#focus-card", { timeout: 20000 });
  await page.waitForSelector("#atlas-canvas", { timeout: 5000 });

  /* ── 1. 首屏：标题、星盘画布、天机批语、焦点卡 ── */
  assert.equal(await page.locator("h1.page-title").textContent(), "天机星盘");
  assert((await page.locator("header#masthead").innerText()).includes("ORACLE ATLAS"));
  assert((await page.locator("#sky-sim-chip").textContent()).includes("3,000"), "应显示 3,000 条时间线");
  assert((await page.locator("#masthead").innerText()).includes("5 颗主星在轨"), "应统计在轨主星数");
  assert((await page.locator("#reading").innerText()).includes("天机焦点"));
  const focusTitle = await page.locator("#focus-card h2.focus-title").textContent();
  assert(focusTitle && focusTitle.length > 0, "焦点卡应展示主星标题");
  const readingText = await page.locator("#reading").innerText();
  assert(readingText.includes("今日天机"), "应渲染今日天机批语卡");
  assert(readingText.includes("星象天气"), "应渲染星象天气");
  assert((await page.locator(".omen").textContent()).trim().length > 0, "天机批语不应为空");
  assert((await page.locator(".weather-name").textContent()).trim().length > 0, "星象名不应为空");
  for (const label of ["天命值", "破局概率", "心流负荷"]) {
    assert(readingText.includes(label), "应渲染仪表：" + label);
  }
  assert((await page.locator("#below").innerText()).length > 40, "下方应有宜忌 / 未来 / 因果链区域");

  // 画布确实画出了东西（如果有 2D 上下文，采样非透明像素）
  const canvasInfo = await page.evaluate(() => {
    const c = document.querySelector("#atlas-canvas");
    const out = { w: c.width, h: c.height, painted: null };
    try {
      const ctx = c.getContext("2d");
      if (ctx && out.w > 0 && out.h > 0) {
        const img = ctx.getImageData(0, 0, out.w, out.h).data;
        let nonEmpty = 0;
        for (let i = 3; i < img.length; i += 4 * 97) if (img[i] > 0) nonEmpty++;
        out.painted = nonEmpty;
      }
    } catch {
      /* 跨域或上下文不可读时只校验尺寸 */
    }
    return out;
  });
  assert(canvasInfo.w > 100 && canvasInfo.h > 100, "星盘画布应有实际尺寸");
  if (canvasInfo.painted !== null) assert(canvasInfo.painted > 0, "星盘画布应绘制出内容");

  /* ── 2. 自动对账：星标写进事项、标记写进日历 ── */
  await page.waitForFunction(() => Object.keys(window.__mock.badges).length > 0, null, { timeout: 10000 });
  const synced = await state(page, () => ({
    badges: window.__mock.badges,
    marks: window.__mock.marks,
    status: document.querySelector("#sync-status").textContent,
  }));
  assert(synced.badges.t1 && synced.badges.t1.text, "奇点事项应有星标");
  assert(Object.keys(synced.marks).length >= 1, "应写入日历标记");
  assert(/已写入 \d+ 个事项星标/.test(synced.status), "页脚应显示已写入数量：" + synced.status);

  await page.screenshot({ path: path.join(OUT_DIR, "browser-desktop-atlas.png") });

  /* ── 3. 切换焦点：点按另一颗星体 ── */
  const selectedNow = await page.evaluate(
    () => document.querySelector("[data-select].active")?.getAttribute("data-select") || null,
  );
  const targetId = await page.evaluate((sel) => {
    const rows = [...document.querySelectorAll("[data-select]")];
    const pick = rows.find((el) => el.getAttribute("data-select") !== sel);
    if (!pick) return null;
    pick.click();
    return pick.getAttribute("data-select");
  }, selectedNow);
  assert(targetId, "应能点选到另一个事项入口");
  await page.waitForFunction(
    () => [...document.querySelectorAll("[data-select].active")].some((el) => el.getAttribute("data-select") !== null),
    null,
    { timeout: 5000 },
  );
  const activeAfter = await page.evaluate(() =>
    document.querySelector("[data-select].active")?.getAttribute("data-select"),
  );
  assert.equal(activeAfter, targetId, "点选后应切换选中项");
  const newTitle = await page.locator("#focus-card h2.focus-title").textContent();
  assert(newTitle && newTitle.length > 0, "切换后焦点卡应更新");

  /* ── 4. 重置视角、重推、打开事项 ── */
  await page.click("#reset-orbit");
  await page.click("#refresh");
  await page.waitForFunction(() => window.__mock.toasts.includes("星盘已重新推演"), null, { timeout: 8000 });
  await page.waitForSelector("#refresh:not([disabled])", { timeout: 5000 });
  const openBtn = page.locator("[data-open]").first();
  await openBtn.click();
  await wait(80);
  assert((await state(page, () => window.__mock.opened.length)) >= 1, "点「打开事项」应调用 nt.ui.open");

  /* ── 5. 星标同步开关：关掉清空、再开恢复 ── */
  await page.waitForFunction(() => document.querySelector("#sync-toggle")?.getAttribute("aria-checked") === "true");
  await page.click("#sync-toggle");
  await page.waitForFunction(
    () =>
      document.querySelector("#sync-toggle")?.getAttribute("aria-checked") === "false" &&
      Object.keys(window.__mock.badges).length === 0,
    null,
    { timeout: 8000 },
  );
  const off = await state(page, () => ({
    badges: Object.keys(window.__mock.badges).length,
    marks: Object.keys(window.__mock.marks).length,
    cfg: window.__mock.config["oa.config"],
    status: document.querySelector("#sync-status").textContent,
  }));
  assert.equal(off.cfg.sync, false, "开关状态应落盘到 oa.config");
  assert.equal(off.badges, 0, "关闭后应摘除全部星标");
  assert.equal(off.marks, 0, "关闭后应清空全部日历标记");
  assert(off.status.includes("星标同步已关闭"), "应给出关闭反馈：" + off.status);

  await page.click("#sync-toggle");
  await page.waitForFunction(
    () =>
      document.querySelector("#sync-toggle")?.getAttribute("aria-checked") === "true" &&
      Object.keys(window.__mock.badges).length > 0,
    null,
    { timeout: 8000 },
  );
  assert.equal(await state(page, () => window.__mock.config["oa.config"].sync), true);

  /* ── 6. 数据事件：新增事项后自动重算，星盘主星数变化 ── */
  const callsBefore = await state(page, () => window.__mock.dataCalls);
  await page.evaluate(() => {
    const m = window.__mock;
    m.data.tasks.push(m.task("t9", "新加的事项", "ready", { due: { date: m.iso(1) } }));
    m.handlers.data();
  });
  await page.waitForFunction(() => document.querySelector("#masthead").innerText.includes("6 颗主星在轨"), null, {
    timeout: 8000,
  });
  assert((await state(page, () => window.__mock.dataCalls)) > callsBefore, "数据事件应触发重新读取");

  /* ── 6b. 1.6 新面：侧边栏摘要、卡片、筛选按钮 ── */
  await page.waitForFunction(() => !!window.__mock.sidebar.atlas, null, { timeout: 8000 });
  const surf = await page.evaluate(() => ({
    sidebar: window.__mock.sidebar.atlas,
    cards: Object.keys(window.__mock.cards),
    card: window.__mock.cards.oracle,
  }));
  assert(surf.sidebar.value && surf.sidebar.value.includes("天命"), "侧边栏首项应是天命值");
  assert(Array.isArray(surf.sidebar.items) && surf.sidebar.items.length > 0, "侧边栏应带焦点条目");
  for (const item of surf.sidebar.items) {
    assert(item.id && item.title, "侧边栏条目应有 id 与标题");
    assert(item.title.length <= 30, "侧边栏标题不应超过 30 字：" + item.title);
  }
  assert(surf.cards.includes("oracle"), "应写入 oracle 卡片");
  assert(surf.card.title.length <= 20 && surf.card.text.length <= 200, "卡片标题/正文不应超限");
  const shortcutUrl = await checkCardLinks(browser, page, pageErrors);

  await page.click("#filter-toggle");
  await page.waitForFunction(() => !!window.__mock.filter, null, { timeout: 5000 });
  const filterOn = await page.evaluate(() => window.__mock.filter);
  assert.equal(filterOn.page, "next", "筛选应作用在「接下来」页");
  await page.evaluate(() => Object.assign(window.__mock.filter.rule, { days: 3, undated: true, tags: ["keep"] }));
  const ids = Object.keys(filterOn.rule.badges || {});
  assert(ids.length === 1, "筛选里应只挂本插件的星标条件：" + JSON.stringify(filterOn.rule.badges));
  await page.click("#filter-toggle");
  await page.waitForFunction(
    () => !window.__mock.filter || !Object.keys(window.__mock.filter.rule?.badges || {}).length,
    null,
    { timeout: 5000 },
  );

  assert.deepEqual(await page.evaluate(() => window.__mock.filter.rule), { days: 3, undated: true, tags: ["keep"] });
  /* ── 7. 读取失败：数据事件触发重读失败 → 错误卡；重试后恢复 ── */
  await page.evaluate(() => {
    window.__mock.failData = "模拟读取失败";
    window.__mock.handlers.data();
  });
  await page.waitForSelector(".error-card", { timeout: 8000 });
  assert((await page.locator(".error-card").innerText()).includes("模拟读取失败"), "错误卡应展示真实错误信息");
  await page.evaluate(() => {
    window.__mock.failData = null;
  });
  await page.click("#retry");
  await page.waitForSelector("#focus-card", { timeout: 8000 });
  assert.equal(await page.locator(".error-card").count(), 0, "重试成功后错误卡应消失");

  /* ── 8. 空星盘：引导文案而不是空白 ── */
  await page.evaluate(() => {
    const m = window.__mock;
    m.data.tasks = [];
    m.data.dependencies = [];
    m.handlers.data();
  });
  await page.waitForFunction(() => document.querySelector("#reading").innerText.includes("星图尚未点亮"), null, {
    timeout: 8000,
  });
  assert((await page.locator("#reading").innerText()).includes("在 NextTodo 里添加第一件事项"), "空状态应展示引导");

  /* ── 9. 换一份单事项数据，切换英文界面 ── */
  await page.evaluate(() => {
    const m = window.__mock;
    m.data.tasks = [m.task("e1", "Buy cat food", "ready", { due: { date: m.iso(1) } })];
    m.data.dependencies = [];
    m.handlers.data();
  });
  await page.waitForFunction(
    () => document.querySelector("#focus-card h2.focus-title")?.textContent === "Buy cat food",
    null,
    { timeout: 8000 },
  );
  await page.evaluate(() => {
    window.__mock.lang = "en";
    window.__mock.handlers.context();
  });
  await page.waitForFunction(() => document.querySelector("h1.page-title")?.textContent === "Oracle Atlas", null, {
    timeout: 8000,
  });
  const enText = await page.locator("#reading").innerText();
  assert(enText.includes("FOCUS STAR") || enText.includes("Focus"), "英文界面应切换焦点卡文案：" + enText.slice(0, 80));
  await wait(300);

  /* ── 10. 手机窄屏截图 ── */
  await page.setViewportSize({ width: 420, height: 900 });
  await page.evaluate(() => {
    const m = window.__mock;
    m.lang = "zh";
    m.handlers.context();
  });
  await page.waitForFunction(() => document.querySelector("h1.page-title")?.textContent === "天机星盘", null, {
    timeout: 8000,
  });
  await page.waitForSelector("#atlas-canvas", { timeout: 5000 });
  await wait(500);
  await page.screenshot({ path: path.join(OUT_DIR, "browser-phone-atlas.png") });

  await page.evaluate(() => {
    const m = window.__mock;
    m.data.tasks = Array.from({ length: 70 }, (_, i) =>
      m.task("extra" + i, "事项-" + i, i === 68 ? "paused" : "ready"),
    );
    m.handlers.data();
  });
  await page.waitForFunction(() => document.querySelector("#finder-label").textContent.includes("70"));
  await page.click("#finder summary");
  await page.waitForSelector(".match");
  assert.equal(await page.locator(".match").count(), 12);
  await page.click('[data-step="1"]');
  assert.equal(await page.locator(".finder-pages span").textContent(), "2 / 6");
  await page.click('[data-category="paused"]');
  assert.equal(await page.locator(".match").count(), 1);
  await page.click('[data-category="all"]');
  await page.fill("#star-search", "事项-69");
  await page.click(".match");
  assert.equal(await page.locator(".focus-title").textContent(), "事项-69");
  for (const width of [320, 360, 420, 768, 1024]) {
    await page.setViewportSize({ width, height: 820 });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      "horizontal overflow at " + width,
    );
  }
  await page.goto(new URL("settings.html", PAGE_URL).href);
  await page.waitForSelector("[data-toggle]", { state: "attached" });
  await page.evaluate(() => {
    window.nt.storage.set = async () => {
      throw Error("offline");
    };
    document.querySelector('[data-toggle="sync"]').dispatchEvent(new Event("change"));
  });
  await page.waitForFunction(() => document.querySelector('[role="status"]').textContent.includes("保存失败"));
  assert(await page.locator('[data-toggle="sync"]').evaluate((el) => el.hasAttribute("checked")));
  if (shortcutUrl) await checkShortcut(page, shortcutUrl);
  await checkBackground(page);
  await checkSettingsSync(page);
  assert.equal(pageErrors.length, 0, "页面不应有未捕获错误：" + pageErrors.join(" | "));

  await browser.close();
  const entry = COMPAT ? "兼容版今日卡片回到星盘" : "标准版快捷入口";
  console.log(`browser: 星图、自动对账、筛选、设置、错误重试、空状态、英文、窄屏、卡片定位、${entry}、跨天恢复 OK`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
