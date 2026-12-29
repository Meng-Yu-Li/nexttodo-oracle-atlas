import type { Analysis, AtlasNode, Lang, Role } from "./core";
import { hashString } from "./core";

type RGB = [number, number, number];

interface Palette {
  dark: boolean;
  base: RGB;
  base2: RGB;
  ink: RGB;
  accent: RGB;
  accentSoft: RGB;
  error: RGB;
  stars: RGB[];
  font: string;
}

interface StarPoint {
  id: string;
  x: number;
  y: number;
  r: number;
}

interface BackStar {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
  hue: number;
  big: boolean;
}

interface LayoutStar {
  node: AtlasNode;
  x: number;
  y: number;
  r: number;
  color: RGB;
  ring: number;
}

const TAU = Math.PI * 2;

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function lum(c: RGB): number {
  return (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
}

function rgba(c: RGB, alpha: number): string {
  return `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function brighten(c: RGB, toward: RGB, minLum: number): RGB {
  if (lum(c) >= minLum) return c;
  const need = clamp((minLum - lum(c)) / Math.max(0.05, 1 - lum(c)) + 0.08, 0.1, 0.8);
  return mix(c, toward, need);
}

function rngFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function cssColor(varName: string, probe: HTMLElement, fallback: RGB): RGB {
  probe.style.color = "";
  probe.style.color = `var(${varName})`;
  const computed = getComputedStyle(probe).color;
  const match = computed.match(/rgba?\(([^)]+)\)/);
  if (!match) return fallback;
  const parts = match[1].split(/[\s,/]+/).map(Number);
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return fallback;
  return [parts[0], parts[1], parts[2]];
}

function readPalette(dark: boolean): Palette {
  const probe = document.createElement("span");
  probe.style.cssText = "position:fixed;left:-9999px;top:0;width:0;height:0;visibility:hidden;pointer-events:none;";
  document.body.appendChild(probe);
  const baseFallback: RGB = dark ? [8, 22, 17] : [17, 36, 29];
  const inkFallback: RGB = dark ? [235, 232, 220] : [244, 239, 224];
  const accentFallback: RGB = dark ? [231, 201, 127] : [224, 196, 128];
  const bodyStyle = getComputedStyle(document.body);
  const rootStyle = getComputedStyle(document.documentElement);
  const font =
    rootStyle.getPropertyValue("--nt-font").trim() ||
    bodyStyle.getPropertyValue("--nt-font").trim() ||
    bodyStyle.fontFamily ||
    "sans-serif";

  let palette: Palette;
  if (dark) {
    const surface = cssColor("--nt-surface-low", probe, baseFallback);
    const container = cssColor("--nt-surface-container", probe, surface);
    const surfaceHigh = cssColor("--nt-surface-high", probe, container);
    const ink = cssColor("--nt-text", probe, inkFallback);
    const accent = cssColor("--nt-primary", probe, accentFallback);
    const rawStars = [
      accent,
      cssColor("--nt-inverse-primary", probe, accent),
      cssColor("--nt-chart-2", probe, accent),
      cssColor("--nt-chart-4", probe, accent),
      cssColor("--nt-chart-5", probe, accent),
      cssColor("--nt-chart-3", probe, accent),
    ].map((c) => brighten(c, ink, 0.5));
    palette = {
      dark,
      base: mix(surface, container, 0.32),
      base2: mix(container, surfaceHigh, 0.45),
      ink,
      accent: brighten(accent, ink, 0.56),
      accentSoft: mix(accent, ink, 0.34),
      error: brighten(cssColor("--nt-error", probe, [235, 104, 96]), ink, 0.56),
      stars: rawStars,
      font,
    };
  } else {
    const base = cssColor("--nt-inverse-surface", probe, baseFallback);
    const primary = cssColor("--nt-primary", probe, accentFallback);
    const ink = cssColor("--nt-on-inverse-surface", probe, inkFallback);
    const accent = brighten(cssColor("--nt-inverse-primary", probe, accentFallback), ink, 0.62);
    const selection = cssColor("--nt-selection", probe, ink);
    const soft = brighten(cssColor("--nt-primary-container", probe, accent), ink, 0.58);
    const rawStars = [
      accent,
      soft,
      brighten(cssColor("--nt-chart-2", probe, accent), ink, 0.6),
      brighten(cssColor("--nt-chart-4", probe, accent), ink, 0.6),
      brighten(cssColor("--nt-chart-5", probe, accent), ink, 0.6),
      brighten(cssColor("--nt-chart-3", probe, accent), ink, 0.6),
    ];
    palette = {
      dark,
      base,
      base2: mix(base, primary, 0.2),
      ink,
      accent,
      accentSoft: brighten(selection, ink, 0.68),
      error: brighten(mix(cssColor("--nt-error", probe, [235, 104, 96]), ink, 0.46), ink, 0.62),
      stars: rawStars,
      font,
    };
  }
  probe.remove();
  return palette;
}

const ROLE_COLOR_INDEX: Record<Role, number> = {
  singularity: 0,
  quick: 1,
  critical: 2,
  spark: 3,
};

const EARTHLY_BRANCHES = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];

function truncate(text: string, max: number): string {
  const arr = Array.from(text.trim());
  return arr.length > max ? `${arr.slice(0, max).join("")}…` : arr.join("");
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export class AtlasCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private wrap: HTMLElement;
  private analysis: Analysis | null = null;
  private lang: Lang = "zh";
  private palette: Palette | null = null;
  private backStars: BackStar[] = [];
  private layoutNodes: AtlasNode[] = [];
  private layoutEdges: { from: string; to: string; bend: number; phase: number }[] = [];
  private points: StarPoint[] = [];
  private selectedId: string | null = null;
  private hoverId: string | null = null;
  private raf = 0;
  private startAt = performance.now();
  private width = 0;
  private height = 0;
  private dpr = 1;
  private angle = 0;
  private dragging = false;
  private moved = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragStartAngle = 0;
  private onSelect: (id: string | null) => void;
  private resizeObs: ResizeObserver | null = null;
  private reduceMotion = false;
  private destroyed = false;
  /** 静态层（天空底色、星云、背景星尘）缓存，只重绘动态层。 */
  private staticLayer: HTMLCanvasElement | null = null;
  private staticKey = "";
  /** 减少动效时只有需要重绘才画；静止时不排下一帧。 */
  private dirty = true;
  private lastFrame = 0;
  /** 只跟踪按下时的那根手指，避免多指抬起时把另一根手指的拖动一起结束。 */
  private activePointerId: number | null = null;

  constructor(canvas: HTMLCanvasElement, wrap: HTMLElement, onSelect: (id: string | null) => void) {
    this.canvas = canvas;
    this.wrap = wrap;
    this.onSelect = onSelect;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D is unavailable");
    this.ctx = ctx;
    this.reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(this.wrap);
    this.resize();

    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerCancel);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("dblclick", this.onDoubleClick);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.raf = requestAnimationFrame((t) => this.loop(t));
  }

  setScene(analysis: Analysis, dark: boolean, lang: Lang, selectedId: string | null) {
    this.analysis = analysis;
    this.lang = lang;
    this.palette = readPalette(dark);
    this.selectedId = selectedId;
    // Limit the number of labels on screen. A focused star outside the first group
    // brings its immediate neighbours with it so their links stay visible.
    const head = analysis.nodes.slice(0, 14);
    const focus = selectedId && analysis.nodeById[selectedId];
    this.layoutNodes = head;
    if (focus && !head.includes(focus)) {
      const adjacent = new Set(focus.blockedBy);
      for (const edge of analysis.edges) if (edge.from === focus.id) adjacent.add(edge.to);
      const neighbours = analysis.nodes.filter((n) => adjacent.has(n.id));
      this.layoutNodes = Array.from(new Set([focus, ...neighbours, ...head])).slice(0, 14);
    }
    const ids = new Set(this.layoutNodes.map((n) => n.id));
    this.layoutEdges = analysis.edges
      .filter((e) => ids.has(e.from) && ids.has(e.to))
      .map((e) => ({
        from: e.from,
        to: e.to,
        bend:
          (hashString(`${e.from}>${e.to}`) % 2 === 0 ? 1 : -1) *
          (0.13 + ((hashString(`${e.to}<${e.from}`) % 100) / 100) * 0.09),
        phase: (hashString(`${e.from}~${e.to}`) % 1000) / 1000,
      }));
    const seed = analysis.seed || 1;
    const rng = rngFrom(seed ^ 0x9e3779b9);
    const density = clamp(Math.round((this.width * this.height) / (this.width < 430 ? 780 : 1080)), 95, 240);
    this.backStars = Array.from({ length: density }, () => ({
      x: rng(),
      y: rng(),
      r: 0.35 + rng() * 1.15,
      phase: rng() * TAU,
      speed: 0.4 + rng() * 1.6,
      hue: Math.floor(rng() * 6),
      big: rng() < 0.075,
    }));
    this.hoverId = null;
    this.staticKey = "";
    this.dirty = true;
    this.kick();
  }

  /** 由设置页决定是否彻底停掉动效（系统 prefers-reduced-motion 之外的用户选择）。 */
  setReduceMotion(value: boolean) {
    if (this.reduceMotion === value) return;
    this.reduceMotion = value;
    this.dirty = true;
    this.kick();
  }

  setSelected(id: string | null) {
    if (this.selectedId === id) return;
    if (this.analysis && id && !this.layoutNodes.some((n) => n.id === id)) {
      this.setScene(this.analysis, nt.context.theme.dark, this.lang, id);
      return;
    }
    this.selectedId = id;
    this.dirty = true;
    this.kick();
  }

  getSelected(): string | null {
    return this.selectedId;
  }

  resetView() {
    this.angle = 0;
    this.dirty = true;
    this.kick();
    if (this.selectedId && this.analysis?.nodeById[this.selectedId]) return;
    this.selectedId = this.analysis?.bottleneck?.id ?? this.analysis?.quickWin?.id ?? this.layoutNodes[0]?.id ?? null;
  }

  rotateBy(delta: number) {
    this.angle += delta;
    this.dirty = true;
    this.kick();
  }

  destroy() {
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.staticLayer = null;
    this.resizeObs?.disconnect();
    const c = this.canvas;
    c.removeEventListener("pointerdown", this.onPointerDown);
    c.removeEventListener("pointermove", this.onPointerMove);
    c.removeEventListener("pointerup", this.onPointerUp);
    c.removeEventListener("pointercancel", this.onPointerCancel);
    c.removeEventListener("pointerleave", this.onPointerLeave);
    c.removeEventListener("dblclick", this.onDoubleClick);
    document.removeEventListener("visibilitychange", this.onVisibility);
  }

  private resize() {
    const rect = this.wrap.getBoundingClientRect();
    const w = Math.max(200, Math.round(rect.width));
    const h = Math.max(260, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.staticKey = "";
    this.dirty = true;
    this.kick();
    if (this.analysis && this.palette) this.buildBackStars();
  }

  private buildBackStars() {
    if (!this.analysis) return;
    const seed = this.analysis.seed || 1;
    const rng = rngFrom(seed ^ 0x9e3779b9);
    const density = clamp(Math.round((this.width * this.height) / (this.width < 430 ? 780 : 1080)), 95, 240);
    this.backStars = Array.from({ length: density }, () => ({
      x: rng(),
      y: rng(),
      r: 0.35 + rng() * 1.15,
      phase: rng() * TAU,
      speed: 0.4 + rng() * 1.6,
      hue: Math.floor(rng() * 6),
      big: rng() < 0.075,
    }));
  }

  private onVisibility = () => {
    if (document.hidden) {
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
    } else if (!this.destroyed) {
      this.startAt = performance.now() - 1000;
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.dirty = true;
      this.kick();
    }
  };

  private onPointerDown = (ev: PointerEvent) => {
    if (ev.button !== undefined && ev.button !== 0) return;
    const rect = this.canvas.getBoundingClientRect();
    if (this.activePointerId !== null) return;
    this.activePointerId = ev.pointerId;
    this.dragging = true;
    this.moved = false;
    this.dragStartX = ev.clientX - rect.left;
    this.dragStartY = ev.clientY - rect.top;
    this.dragStartAngle = this.angle;
    this.canvas.setPointerCapture?.(ev.pointerId);
  };

  private onPointerMove = (ev: PointerEvent) => {
    if (this.activePointerId !== null && ev.pointerId !== this.activePointerId) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    if (this.dragging) {
      const dx = x - this.dragStartX;
      if (Math.abs(dx) > 4 || Math.abs(y - this.dragStartY) > 4) this.moved = true;
      if (this.moved) {
        this.angle = this.dragStartAngle + dx * 0.0072;
        this.dirty = true;
        this.kick();
      }
      return;
    }
    const hit = this.hitTest(x, y);
    const next = hit?.id ?? null;
    this.hoverId = next;
    this.canvas.style.cursor = next ? "pointer" : "grab";
  };

  private onPointerUp = (ev: PointerEvent) => {
    if (this.activePointerId !== null && ev.pointerId !== this.activePointerId) return;
    this.activePointerId = null;
    if (!this.dragging) return;
    const rect = this.canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const wasClick = !this.moved;
    this.dragging = false;
    this.canvas.releasePointerCapture?.(ev.pointerId);
    this.canvas.style.cursor = "grab";
    if (wasClick) {
      const hit = this.hitTest(x, y);
      if (hit) {
        this.setSelected(hit.id);
        this.onSelect(hit.id);
      }
    }
  };

  private onPointerCancel = (ev: PointerEvent) => {
    if (this.activePointerId !== null && ev.pointerId !== this.activePointerId) return;
    this.activePointerId = null;
    this.dragging = false;
    this.moved = false;
  };

  private onPointerLeave = () => {
    if (!this.dragging) {
      this.hoverId = null;
    }
  };

  private onDoubleClick = () => {
    this.angle = 0;
    this.dirty = true;
    this.kick();
  };

  private hitTest(x: number, y: number): StarPoint | null {
    let best: StarPoint | null = null;
    let bestD = Infinity;
    for (const p of this.points) {
      const d = Math.hypot(p.x - x, p.y - y);
      const threshold = Math.max(22, p.r + 13);
      if (d < threshold && d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  /** 需要重绘时叫醒渲染循环（减少动效模式下靠它按需画一帧）。 */
  private kick() {
    if (this.destroyed || this.raf) return;
    this.raf = requestAnimationFrame((t) => this.loop(t));
  }

  private loop = (now: number) => {
    if (this.destroyed) return;
    this.raf = 0;
    // 手机上 30fps 足够，桌面 60fps。
    const gap = this.width < 480 ? 33 : 16;
    if (this.reduceMotion) {
      if (!this.dirty) return; // 静止：画完就停，不再排帧
    } else if (now - this.lastFrame < gap) {
      this.raf = requestAnimationFrame((t) => this.loop(t));
      return;
    }
    this.lastFrame = now;
    this.dirty = false;
    const t = this.reduceMotion ? 0 : (now - this.startAt) / 1000;
    this.draw(t);
    if (!this.reduceMotion) this.raf = requestAnimationFrame((t) => this.loop(t));
  };

  private colorFor(node: AtlasNode): RGB {
    const pal = this.palette!;
    if (node.paused) return pal.ink;
    if (node.dueOffset !== null && node.dueOffset < 0) return pal.error;
    if (node.role) return pal.stars[ROLE_COLOR_INDEX[node.role]] ?? pal.accent;
    const folderHash = hashString(node.folderId ?? node.folderName);
    return pal.stars[1 + (folderHash % 5)];
  }

  private layout(w: number, h: number, t: number): LayoutStar[] {
    const nodes = this.layoutNodes;
    const n = nodes.length;
    const cx = w / 2;
    const cy = h * (w < 440 ? 0.51 : 0.5);
    const R = Math.min(w * 0.39, h * 0.365);
    const rings = [Math.min(3, n), Math.min(5, Math.max(0, n - 3)), Math.max(0, n - 8)];
    const radii = [R * 0.36, R * 0.64, R * 0.9];
    const autoRotate = this.reduceMotion ? 0 : 0.032;
    const spin = this.angle + t * autoRotate;
    const out: LayoutStar[] = [];
    let cursor = 0;
    const seedAngle = ((this.analysis?.seed ?? 1) % 360) * (Math.PI / 180);
    for (let ring = 0; ring < 3; ring++) {
      const count = rings[ring];
      for (let k = 0; k < count; k++) {
        const node = nodes[cursor++];
        if (!node) continue;
        const hsh = hashString(node.id);
        const jitter = ((hsh % 1000) / 1000 - 0.5) * (count > 1 ? 0.16 : 0);
        const slot = count > 1 ? k / count : 0;
        const theta = seedAngle + ring * 0.62 + slot * TAU + jitter + spin;
        const rad = radii[ring] * (1 + (((hsh >> 8) % 100) / 100 - 0.5) * 0.07);
        const x = cx + Math.cos(theta) * rad;
        const y = cy + Math.sin(theta) * rad * 0.92;
        const roleBoost = node.role === "singularity" ? 2.4 : node.role ? 1.25 : 0;
        const r = clamp(4.2 + node.score / 26 + roleBoost, 4.4, 12.5);
        out.push({ node, x, y, r, color: this.colorFor(node), ring });
      }
    }
    return out;
  }

  /** 静态层：天空底色、星云、背景星尘。数据/主题/尺寸不变时复用它，只重绘动态层。 */
  private buildStaticLayer() {
    const pal = this.palette;
    if (!pal || !this.analysis) return;
    const { width: w, height: h, dpr } = this;
    const key = `${w}x${h}@${dpr}|${this.analysis.seed}|${rgba(pal.base, 1)}|${rgba(pal.base2, 1)}|${this.backStars.length}`;
    if (this.staticLayer && this.staticKey === key) return;
    const layer = document.createElement("canvas");
    layer.width = Math.round(w * dpr);
    layer.height = Math.round(h * dpr);
    const ctx = layer.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const t = 0;

    // Sky wash
    const sky = ctx.createLinearGradient(0, 0, w, h);
    sky.addColorStop(0, rgba(pal.base, 1));
    sky.addColorStop(0.55, rgba(mix(pal.base, pal.base2, 0.55), 1));
    sky.addColorStop(1, rgba(pal.base2, 1));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const R = Math.min(w * 0.39, h * 0.365);

    // Nebulae drifting behind everything
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const nebulae = [
      {
        x: 0.24 * w + Math.sin(t * 0.07) * 16,
        y: 0.28 * h + Math.cos(t * 0.06) * 12,
        r: R * 1.45,
        c: pal.stars[2],
        a: 0.17,
      },
      {
        x: 0.8 * w + Math.cos(t * 0.05) * 14,
        y: 0.68 * h + Math.sin(t * 0.08) * 16,
        r: R * 1.5,
        c: pal.stars[4] ?? pal.accent,
        a: 0.15,
      },
      {
        x: 0.55 * w + Math.sin(t * 0.09 + 1) * 12,
        y: 0.14 * h + Math.cos(t * 0.05) * 10,
        r: R * 1.15,
        c: pal.stars[1],
        a: 0.11,
      },
    ];
    for (const neb of nebulae) {
      const g = ctx.createRadialGradient(neb.x, neb.y, 0, neb.x, neb.y, neb.r);
      g.addColorStop(0, rgba(neb.c, neb.a));
      g.addColorStop(0.45, rgba(neb.c, neb.a * 0.35));
      g.addColorStop(1, rgba(neb.c, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(neb.x, neb.y, neb.r, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // Dust of background stars
    for (const s of this.backStars) {
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * s.speed + s.phase));
      const sx = s.x * w + Math.sin(t * 0.03 + s.phase) * 1.2;
      const sy = s.y * h + Math.cos(t * 0.025 + s.phase) * 1.2;
      const col = s.hue === 0 ? pal.ink : pal.stars[s.hue % pal.stars.length];
      if (s.big) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = rgba(col, tw * 0.6);
        ctx.lineWidth = 0.8;
        const len = s.r * 3.4;
        ctx.beginPath();
        ctx.moveTo(sx - len, sy);
        ctx.lineTo(sx + len, sy);
        ctx.moveTo(sx, sy - len);
        ctx.lineTo(sx, sy + len);
        ctx.stroke();
        ctx.fillStyle = rgba(col, tw * 0.85);
        ctx.beginPath();
        ctx.arc(sx, sy, s.r * 0.85, 0, TAU);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = rgba(col, tw * 0.55);
        ctx.beginPath();
        ctx.arc(sx, sy, s.r, 0, TAU);
        ctx.fill();
      }
    }

    this.staticLayer = layer;
    this.staticKey = key;
  }

  private draw(t: number) {
    const pal = this.palette;
    const { ctx, width: w, height: h, dpr } = this;
    if (!pal || !this.analysis || w <= 0 || h <= 0) return;
    const zh = this.lang === "zh";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, w, h);

    const radius = w < 440 ? 25 : 30;
    ctx.save();
    roundRect(ctx, 0, 0, w, h, radius);
    ctx.clip();

    const cx = w / 2;
    const cy = h * (w < 440 ? 0.51 : 0.5);
    const R = Math.min(w * 0.39, h * 0.365);

    // 静态层贴图；扫描线、星体呼吸、因果线、标签这些动的部分才逐帧重画
    this.buildStaticLayer();
    if (this.staticLayer) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.staticLayer, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    // Shooting star every ~5.6s
    if (!this.reduceMotion) {
      const cycle = 5.6;
      const p = (t % cycle) / cycle;
      if (p < 0.13) {
        const u = p / 0.13;
        const idx = Math.floor(t / cycle);
        const seed = ((this.analysis.seed + idx * 97) % 1000) / 1000;
        const x0 = w * (0.06 + seed * 0.4);
        const y0 = h * (0.08 + ((seed * 7) % 1) * 0.2);
        const len = Math.min(w, h) * 0.28;
        const x1 = x0 + len;
        const y1 = y0 + len * 0.42;
        const headX = x0 + (x1 - x0) * u;
        const headY = y0 + (y1 - y0) * u;
        const tailX = headX - (x1 - x0) * 0.28;
        const tailY = headY - (y1 - y0) * 0.28;
        const grad = ctx.createLinearGradient(tailX, tailY, headX, headY);
        grad.addColorStop(0, rgba(pal.accentSoft, 0));
        grad.addColorStop(0.75, rgba(pal.accentSoft, Math.sin(u * Math.PI) * 0.75));
        grad.addColorStop(1, rgba(pal.ink, Math.sin(u * Math.PI) * 0.95));
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(headX, headY);
        ctx.stroke();
        ctx.restore();
      }
    }

    // ---------- Astrolabe ----------
    ctx.save();
    ctx.translate(cx, cy);

    // Radar sweep
    if (typeof ctx.createConicGradient === "function" && !this.reduceMotion) {
      const sweepAngle = (t * 0.36) % TAU;
      const conic = ctx.createConicGradient(sweepAngle, 0, 0);
      conic.addColorStop(0, rgba(pal.accent, 0.16));
      conic.addColorStop(0.1, rgba(pal.accent, 0.04));
      conic.addColorStop(0.2, rgba(pal.accent, 0));
      conic.addColorStop(1, rgba(pal.accent, 0));
      ctx.fillStyle = conic;
      ctx.beginPath();
      ctx.arc(0, 0, R * 1.055, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = rgba(pal.accent, 0.22);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(sweepAngle) * R * 1.05, Math.sin(sweepAngle) * R * 1.05);
      ctx.stroke();
    }

    // Rings & ticks
    ctx.strokeStyle = rgba(pal.accent, 0.3);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.04, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = rgba(pal.accent, 0.16);
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.96, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = rgba(pal.ink, 0.12);
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.64, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.36, 0, TAU);
    ctx.stroke();

    const tickCount = 72;
    ctx.strokeStyle = rgba(pal.accent, 0.34);
    for (let i = 0; i < tickCount; i++) {
      const a = (i / tickCount) * TAU + t * 0.018;
      const major = i % 6 === 0;
      const inner = R * 1.045;
      const outer = inner + (major ? 8 : 4);
      ctx.lineWidth = major ? 1.15 : 0.7;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
      ctx.stroke();
    }

    // Rotating dashed orbit rings
    ctx.save();
    ctx.rotate(t * 0.055);
    ctx.setLineDash([2, 8]);
    ctx.strokeStyle = rgba(pal.accentSoft, 0.3);
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.82, 0, TAU);
    ctx.stroke();
    ctx.rotate(-t * 0.14);
    ctx.setLineDash([1, 6]);
    ctx.strokeStyle = rgba(pal.ink, 0.2);
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.5, 0, TAU);
    ctx.stroke();
    ctx.restore();
    ctx.setLineDash([]);

    // Earthly branches on the rim (kept subtle)
    const rimRadius = R * 1.085;
    ctx.font = `${Math.max(9, Math.min(11, R * 0.062))}px ${pal.font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU - t * 0.036 + Math.PI / 2;
      const bx = Math.cos(a) * rimRadius;
      const by = Math.sin(a) * rimRadius;
      const isSelected = this.selectedId && this.analysis.nodeById[this.selectedId];
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillStyle = rgba(isSelected ? pal.accentSoft : pal.ink, 0.44);
      ctx.fillText(EARTHLY_BRANCHES[i], 0, 0);
      ctx.restore();
    }

    // Core
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.1);
    const coreGlow = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 0.36);
    coreGlow.addColorStop(0, rgba(pal.accent, 0.42 + pulse * 0.1));
    coreGlow.addColorStop(0.45, rgba(pal.accent, 0.14));
    coreGlow.addColorStop(1, rgba(pal.accent, 0));
    ctx.fillStyle = coreGlow;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.36, 0, TAU);
    ctx.fill();

    ctx.save();
    ctx.rotate(t * 0.075);
    const tri = R * 0.23;
    ctx.strokeStyle = rgba(pal.accentSoft, 0.5);
    ctx.lineWidth = 1.1;
    for (let k = 0; k < 2; k++) {
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * TAU + (k * Math.PI) / 3 + Math.PI / 2;
        const x = Math.cos(a) * tri;
        const y = Math.sin(a) * tri;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }
    ctx.fillStyle = rgba(pal.ink, 0.55);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + Math.PI / 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * tri, Math.sin(a) * tri, 1.2, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    const orbR = clamp(7 + (this.analysis.destiny / 99) * 7, 7, 14) * (1 + pulse * 0.08);
    const orb = ctx.createRadialGradient(-orbR * 0.25, -orbR * 0.25, 1, 0, 0, orbR * 1.5);
    orb.addColorStop(0, rgba(pal.ink, 0.96));
    orb.addColorStop(0.34, rgba(pal.accentSoft, 0.95));
    orb.addColorStop(0.72, rgba(pal.accent, 0.82));
    orb.addColorStop(1, rgba(pal.accent, 0));
    ctx.fillStyle = orb;
    ctx.beginPath();
    ctx.arc(0, 0, orbR * 1.5, 0, TAU);
    ctx.fill();

    // Orbiting spark around the core
    const orbA = t * 0.55;
    const orbX = Math.cos(orbA) * R * 0.265;
    const orbY = Math.sin(orbA) * R * 0.265;
    ctx.fillStyle = rgba(pal.ink, 0.85);
    ctx.beginPath();
    ctx.arc(orbX, orbY, 1.7, 0, TAU);
    ctx.fill();
    ctx.restore();

    // ---------- Task constellation ----------
    const stars = this.layout(w, h, t);
    this.points = stars.map((s) => ({ id: s.node.id, x: s.x, y: s.y, r: s.r }));
    const pos = new Map(stars.map((s) => [s.node.id, s]));
    const selectedId = this.selectedId;
    const hoverId = this.hoverId;

    // Dependency threads with traveling light
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const edge of this.layoutEdges) {
      const a = pos.get(edge.from);
      const b = pos.get(edge.to);
      if (!a || !b) continue;
      const active = selectedId === edge.from || selectedId === edge.to;
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const ctrlX = mx + (-dy / dist) * dist * edge.bend;
      const ctrlY = my + (dx / dist) * dist * edge.bend;
      const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      grad.addColorStop(0, rgba(a.color, active ? 0.85 : 0.42));
      grad.addColorStop(1, rgba(b.color, active ? 0.85 : 0.42));
      ctx.strokeStyle = grad;
      ctx.lineWidth = active ? 1.7 : 1.1;
      ctx.shadowColor = rgba(pal.accent, active ? 0.55 : 0.28);
      ctx.shadowBlur = active ? 10 : 6;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, b.x, b.y);
      ctx.stroke();

      // Particles flowing before -> after
      const particles = active ? 3 : 2;
      ctx.shadowBlur = 0;
      for (let k = 0; k < particles; k++) {
        const u = (t * (this.reduceMotion ? 0.08 : 0.2) + edge.phase + k / particles) % 1;
        const iu = 1 - u;
        const px = iu * iu * a.x + 2 * iu * u * ctrlX + u * u * b.x;
        const py = iu * iu * a.y + 2 * iu * u * ctrlY + u * u * b.y;
        ctx.fillStyle = rgba(pal.ink, active ? 0.95 : 0.62);
        ctx.beginPath();
        ctx.arc(px, py, active ? 2.2 : 1.6, 0, TAU);
        ctx.fill();
        const halo = ctx.createRadialGradient(px, py, 0, px, py, 7);
        halo.addColorStop(0, rgba(pal.accent, active ? 0.55 : 0.3));
        halo.addColorStop(1, rgba(pal.accent, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(px, py, 7, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();

    // Stars
    for (const s of stars) {
      const { node, x, y, r, color } = s;
      const selected = node.id === selectedId;
      const hovered = node.id === hoverId;
      const waiting = node.task.status === "waiting";
      const paused = node.paused;
      const drawnR = r * (hovered ? 1.16 : 1) * (1 + (selected ? 0.05 * Math.sin(t * 3.2) : 0));

      // Outer aura
      const aura = ctx.createRadialGradient(x, y, 0, x, y, drawnR * 4.6);
      aura.addColorStop(0, rgba(color, selected ? 0.58 : 0.36));
      aura.addColorStop(0.45, rgba(color, selected ? 0.2 : 0.11));
      aura.addColorStop(1, rgba(color, 0));
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(x, y, drawnR * 4.6, 0, TAU);
      ctx.fill();
      ctx.restore();

      // Singularity sparkle
      if (node.role === "singularity") {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(t * 0.25);
        ctx.strokeStyle = rgba(pal.accentSoft, 0.7 + 0.2 * Math.sin(t * 2.4));
        ctx.lineWidth = 1.1;
        const ray = drawnR * 2.2 + 1.5 * Math.sin(t * 2.2);
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * TAU;
          ctx.moveTo(Math.cos(a) * (drawnR + 3), Math.sin(a) * (drawnR + 3));
          ctx.lineTo(Math.cos(a) * ray, Math.sin(a) * ray);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Selection & hover rings
      if (selected) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(t * 0.5);
        ctx.setLineDash([4, 5]);
        ctx.strokeStyle = rgba(pal.accentSoft, 0.95);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, drawnR + 11, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = rgba(pal.ink, 0.55);
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.arc(0, 0, drawnR + 5, 0, TAU);
        ctx.stroke();
        ctx.restore();
      } else if (hovered) {
        ctx.strokeStyle = rgba(pal.ink, 0.55);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, drawnR + 6, 0, TAU);
        ctx.stroke();
      }

      // Core disc
      if (waiting || paused) {
        ctx.fillStyle = rgba(pal.base, 0.88);
        ctx.strokeStyle = rgba(color, paused ? 0.5 : 0.9);
        ctx.lineWidth = 1.6;
        if (paused) ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.arc(x, y, drawnR - 0.6, 0, TAU);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = rgba(pal.ink, 0.65);
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1.4, drawnR * 0.28), 0, TAU);
        ctx.fill();
      } else {
        const disc = ctx.createRadialGradient(x - drawnR * 0.3, y - drawnR * 0.32, 0, x, y, drawnR * 1.2);
        disc.addColorStop(0, rgba(pal.ink, 0.98));
        disc.addColorStop(0.3, rgba(mix(color, pal.ink, 0.45), 1));
        disc.addColorStop(0.75, rgba(color, 1));
        disc.addColorStop(1, rgba(mix(color, pal.base, 0.35), 1));
        ctx.fillStyle = disc;
        ctx.beginPath();
        ctx.arc(x, y, drawnR, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = rgba(pal.ink, 0.36);
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }

    // Labels
    const labelOrder = [...stars].sort((a, b) => {
      const rank = (s: LayoutStar) =>
        s.node.id === selectedId ? 0 : s.node.id === hoverId ? 1 : s.node.roles.length ? 2 : 3;
      const roleWeight = (s: LayoutStar) => (s.node.role === "singularity" ? -30 : s.node.role ? -10 : 0);
      return rank(a) - rank(b) || roleWeight(a) - roleWeight(b) || b.node.score - a.node.score;
    });
    const maxLabels = w < 430 ? 6 : 11;
    const placed: { x: number; y: number; w: number; h: number }[] = [];
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const fontSize = w < 430 ? 10.5 : 11.5;
    ctx.font = `600 ${fontSize}px ${pal.font}`;
    let labelsDrawn = 0;
    for (const s of labelOrder) {
      if (labelsDrawn >= maxLabels) break;
      const selected = s.node.id === selectedId;
      const hovered = s.node.id === hoverId;
      if (!selected && !hovered && !s.node.role && labelsDrawn >= 4) continue;
      const text = truncate(s.node.title, w < 430 ? 7 : 11);
      const tw = ctx.measureText(text).width;
      const bw = tw + (selected ? 22 : 16);
      const bh = fontSize + 10;
      let bx = clamp(s.x - bw / 2, 8, w - bw - 8);
      let by = s.y + s.r + 9;
      if (by + bh > h - 12) by = s.y - s.r - bh - 8;
      if (by < 8) by = 8;
      const rect = { x: bx, y: by, w: bw, h: bh };
      const overlaps = placed.some(
        (p) =>
          !(rect.x + rect.w < p.x - 3 || rect.x > p.x + p.w + 3 || rect.y + rect.h < p.y - 2 || rect.y > p.y + p.h + 2),
      );
      if (overlaps && !selected && !hovered) continue;
      placed.push(rect);
      labelsDrawn++;
      ctx.save();
      roundRect(ctx, bx, by, bw, bh, 7);
      ctx.fillStyle = selected ? rgba(mix(pal.base, pal.accent, 0.14), 0.93) : rgba(pal.base, 0.74);
      ctx.fill();
      if (selected || hovered) {
        ctx.strokeStyle = rgba(pal.accent, selected ? 0.72 : 0.42);
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      let textX = bx + bw / 2;
      if (selected) {
        ctx.fillStyle = rgba(pal.accentSoft, 1);
        ctx.beginPath();
        ctx.arc(bx + 10, by + bh / 2, 2.3, 0, TAU);
        ctx.fill();
        textX += 3;
      }
      ctx.fillStyle = rgba(pal.ink, selected ? 1 : hovered ? 0.95 : 0.82);
      ctx.fillText(text, textX, by + bh / 2 + 0.5);
      ctx.restore();
    }

    // Hover bubble
    if (hoverId && !this.dragging) {
      const s = pos.get(hoverId);
      if (s) {
        const roleNames: Record<Role, [string, string]> = {
          singularity: ["奇点", "Singularity"],
          quick: ["速战", "Quick win"],
          critical: ["命脉", "Critical path"],
          spark: ["星火", "Spark"],
        };
        const dueText = (o: number | null) =>
          o === null
            ? zh
              ? "无期限"
              : "No due date"
            : o < 0
              ? zh
                ? `逾期 ${-o} 天`
                : `${-o}d overdue`
              : o === 0
                ? zh
                  ? "今天截止"
                  : "Due today"
                : zh
                  ? `${o} 天后截止`
                  : `Due in ${o}d`;
        const line1 = truncate(s.node.title, zh ? 13 : 24);
        const line2 = `${s.node.role ? (zh ? roleNames[s.node.role][0] : roleNames[s.node.role][1]) + " · " : ""}${dueText(s.node.dueOffset)}`;
        ctx.font = `600 ${fontSize}px ${pal.font}`;
        const w1 = ctx.measureText(line1).width;
        ctx.font = `${fontSize - 1}px ${pal.font}`;
        const w2 = ctx.measureText(line2).width;
        const bw = Math.max(w1, w2) + 22;
        const bh = fontSize * 2 + 19;
        let bx = clamp(s.x + 15, 8, w - bw - 8);
        let by = clamp(s.y - bh - 12, 8, h - bh - 8);
        if (bx < s.x + 8 && s.x + 15 > w - bw - 8) bx = clamp(s.x - bw - 15, 8, w - bw - 8);
        ctx.save();
        ctx.shadowColor = rgba(pal.base, 0.7);
        ctx.shadowBlur = 14;
        roundRect(ctx, bx, by, bw, bh, 10);
        ctx.fillStyle = rgba(mix(pal.base2, pal.base, 0.25), 0.96);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = rgba(pal.accent, 0.55);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.font = `600 ${fontSize}px ${pal.font}`;
        ctx.fillStyle = rgba(pal.ink, 0.98);
        ctx.fillText(line1, bx + 11, by + 8);
        ctx.font = `${fontSize - 1}px ${pal.font}`;
        ctx.fillStyle = rgba(pal.accentSoft, 0.95);
        ctx.fillText(line2, bx + 11, by + 10 + fontSize + 4);
        ctx.restore();
      }
    }

    // Soft corner vignette
    const vignette = ctx.createRadialGradient(cx, cy, R * 0.85, cx, cy, Math.max(w, h) * 0.78);
    vignette.addColorStop(0, rgba(pal.base, 0));
    vignette.addColorStop(1, rgba(pal.base, 0.68));
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);

    ctx.restore();
  }
}
