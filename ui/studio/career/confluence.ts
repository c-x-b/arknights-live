import { loop } from './loop';
import { calm } from './motion';
import { clamp, mix, smooth } from './palette';

/** 悬停过渡的秒数；离开流带边缘多少像素以内仍算在这一束上 */
const HOVER = 0.15,
  HOLD = 2;

type Rgb = [number, number, number];
const ink = (c: Rgb, a: number) => `rgba(${c.join()},${a.toFixed(3)})`;
const pale = (c: Rgb, k: number) => c.map((v) => Math.round(mix(v, 255, k))) as Rgb;
const UNKNOWN: Rgb = [140, 146, 153];

function parse(color: string): Rgb {
  const g = document.createElement('canvas').getContext('2d')!;
  g.fillStyle = color;
  const hex = parseInt(String(g.fillStyle).slice(1), 16);
  return [hex >> 16, (hex >> 8) & 255, hex & 255];
}

/** 一个来源。c0–c1 是它在右侧立柱上占的一段，t0–t1 是要走到的位置。 */
interface Part {
  key: string;
  on: boolean;
  node: HTMLElement;
  unknown: boolean;
  t0: number;
  t1: number;
  c0: number;
  c1: number;
  alpha: number;
  lit: number;
  /** 这一行在列表里的位置、高度、不透明度和露出来的比例 */
  y: number | null;
  rh: number;
  op: number;
  see: number;
  band: Path2D | null;
}

/** 层数来源的汇流图：每一项按占比变成一束，汇进右侧代表总层数的立柱。 */
export function createConfluence(canvas: HTMLCanvasElement, list: HTMLElement) {
  const g = canvas.getContext('2d')!,
    root = document.documentElement;
  const tone = parse(getComputedStyle(list).getPropertyValue('--sources').trim());
  const parts = new Map<string, Part>();
  let drawn: Part[] = [],
    sig = '',
    pulse = -1;
  let W = 0,
    H = 0,
    ratio = 1,
    x0 = 0,
    x1 = 0,
    cx = 0;
  let over: string | null = null,
    at: [number, number] | null = null;

  /** 换尺寸会清空画布，所以量完马上在同一帧里重画。 */
  function measure() {
    if (!list.clientWidth) return;
    W = list.clientWidth;
    H = list.clientHeight;
    ratio = Math.min(3, window.devicePixelRatio || 1);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    canvas.style.left = list.offsetLeft + 'px';
    canvas.style.top = list.offsetTop + 'px';
    canvas.width = Math.round(W * ratio);
    canvas.height = Math.round(H * ratio);
    const bar = list.querySelector('.src-bar')?.getBoundingClientRect();
    if (bar) {
      x0 = bar.left - list.getBoundingClientRect().left;
      x1 = x0 + bar.width;
      cx = x1 - clamp((x1 - x0) * 0.075, 10, 16);
    }
    frame(0);
  }

  // 目标随数据换，画面从当前值追过去，连续切换不会排队。
  function sync() {
    let sum = 0,
      now = '';
    for (const p of parts.values()) p.on = false;
    for (const node of list.querySelectorAll<HTMLElement>(':scope > .src')) {
      const key = node.dataset.source!,
        share = Number(node.dataset.share) || 0;
      let p = parts.get(key);
      if (!p) parts.set(key, (p = { key, node, on: true, unknown: false, t0: 0, t1: 0, c0: sum, c1: sum, alpha: 0, lit: 0, y: null, rh: 0, op: 1, see: 1, band: null }));
      p.on = true;
      p.node = node;
      p.unknown = node.classList.contains('is-unknown');
      p.t0 = sum;
      p.t1 = sum += share;
      now += key + share.toFixed(4) + '|';
    }
    if (now !== sig) {
      if (sig && !calm()) pulse = -0.8;
      sig = now;
    }
    if (!x1) measure();
    run.wake();
  }

  function frame(dt: number) {
    const snap = calm(),
      k = snap ? 1 : 1 - Math.exp(-dt / 0.082),
      fast = snap ? 1 : 1 - Math.exp(-dt / 0.04);
    let busy = false;
    const moving = list.getAnimations({ subtree: true }).some((a) => a.playState === 'running');
    const go = (p: Part, name: 'alpha' | 'c0' | 'c1', to: number, f: number) => {
      const d = to - p[name];
      if (Math.abs(d) < 0.0004) return void (p[name] = to);
      p[name] += d * f;
      busy = true;
    };
    const top = list.getBoundingClientRect().top;
    for (const p of [...parts.values()]) {
      if (p.on) {
        const r = p.node.getBoundingClientRect();
        p.y = r.top - top;
        p.rh = r.height;
        p.op = moving ? Number(getComputedStyle(p.node).opacity) : 1;
        p.see = clamp((Math.min(H, p.y + p.rh) - Math.max(0, p.y)) / p.rh, 0, 1);
        go(p, 'alpha', 1, k);
        go(p, 'c0', p.t0, k);
        go(p, 'c1', p.t1, k);
      } else {
        go(p, 'alpha', 0, fast);
        if (p.alpha < 0.01) {
          parts.delete(p.key);
          continue;
        }
      }
      const to = p.on && p.key === over ? 1 : 0;
      if (p.lit !== to) {
        p.lit = snap ? to : clamp(p.lit + (to ? dt : -dt) / HOVER, 0, 1);
        busy = true;
      }
    }
    if (pulse > -1) {
      pulse += dt / 0.46;
      if (pulse >= 1.25) pulse = -1;
      else busy = true;
    }
    paint();
    // 图形动了，鼠标没动：按这一帧画出来的样子再判断一次。
    look();
    return busy || moving;
  }

  // 悬停只加一道贴着内边的浅色细线和一点亮度，形状不变，其他几束不动。
  function paint() {
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, W, H);
    drawn = [...parts.values()].sort((a, b) => a.lit - b.lit || a.c0 - b.c0);
    for (const p of drawn) {
      const y0 = p.c0 * H,
        y1 = p.c1 * H,
        tall = y1 - y0,
        gap = tall > 4 ? 1 : tall > 2 ? 0.5 : 0,
        top = y0 + gap,
        low = Math.max(top + 0.8, y1 - gap);
      const c = p.unknown ? UNKNOWN : tone,
        warm = pale(c, p.unknown ? 0.43 : 0.34);
      const lit = smooth(p.lit),
        see = smooth(p.see) * p.alpha * p.op,
        strong = mix(0.34, 1, Math.max(smooth(p.see), lit * 0.8)) * p.alpha;
      const column = (color: string) => {
        g.fillStyle = color;
        g.fillRect(cx, top, x1 - cx, low - top);
      };
      p.band = null;
      if (see > 0.01 && p.y != null) {
        const mid = p.y + p.rh / 2,
          half = clamp(tall, 1.5, p.rh * 0.72) / 2,
          a = mid - half,
          b = mid + half,
          bend = (cx - x0) * 0.52;
        const ribbon = (end?: number) => {
          const q = new Path2D();
          q.moveTo(x0, a);
          q.bezierCurveTo(x0 + bend, a, cx - bend, top, cx, top);
          if (end) {
            q.lineTo(end, top);
            q.lineTo(end, low);
          }
          q.lineTo(cx, low);
          q.bezierCurveTo(cx - bend, low, x0 + bend, b, x0, b);
          q.closePath();
          return q;
        };
        const band = (p.band = ribbon()),
          m = g.createLinearGradient(x0, 0, cx, 0);
        m.addColorStop(0, ink(c, (0.1 + lit * 0.08) * see));
        m.addColorStop(0.45, ink(c, (0.2 + lit * 0.12) * see));
        m.addColorStop(1, ink(c, (0.56 + lit * 0.14) * see));
        g.fillStyle = m;
        g.fill(band);
        // 换盟约后有一道光从左扫到右。
        if (pulse > -0.15) {
          const s = mix(x0 - 50, cx + 30, pulse),
            z = 0.4 * see * (1 - smooth((pulse - 0.85) / 0.4)),
            l = g.createLinearGradient(s - 46, 0, s + 16, 0);
          l.addColorStop(0, ink(warm, 0));
          l.addColorStop(0.75, ink(warm, z));
          l.addColorStop(1, ink(warm, 0));
          g.fillStyle = l;
          g.fill(band);
        }
        g.fillStyle = ink(c, 0.75 * see);
        g.fillRect(x0, a, 2, half * 2);
        column(ink(pale(c, 0.16 * lit), strong));
        if (lit > 0.01) {
          const edge = ribbon(x1);
          g.save();
          g.clip(edge);
          g.lineWidth = 2;
          g.lineJoin = 'round';
          g.strokeStyle = ink(pale(c, 0.42), 0.8 * lit * see);
          g.stroke(edge);
          g.restore();
        }
      } else column(ink(pale(c, 0.16 * lit), strong));
      if (pulse > 0.55) column(ink(warm, Math.sin(Math.PI * clamp((pulse - 0.55) / 0.7, 0, 1)) * 0.4 * see));
    }
  }

  // 命中分三块：左侧按行，中间按这一帧真正画出来的流带，右侧立柱按占比区间。
  function find(px: number, py: number): Part | null {
    const r = list.getBoundingClientRect(),
      x = px - r.left,
      y = py - r.top;
    if (x < 0 || y < 0 || y >= H || x > x1 + 6) return null;
    // 图会从固定的顶栏下面滚过去，被别的东西盖住时不算。
    if (!document.elementFromPoint(px, py)?.closest('.origin')) return null;
    if (x >= cx) return drawn.find((p) => p.on && y >= p.c0 * H && y < p.c1 * H) ?? null;
    if (x < x0) return drawn.find((p) => p.on && p.y != null && y >= p.y && y < p.y + p.rh) ?? null;
    const X = x * ratio,
      Y = y * ratio;
    for (let i = drawn.length; i--; ) if (drawn[i].on && drawn[i].band && g.isPointInPath(drawn[i].band!, X, Y)) return drawn[i];
    // 正好压在边缘上时留在当前这一束，鼠标抖动不会来回闪。
    const now = over == null ? undefined : parts.get(over);
    if (!now?.on || !now.band) return null;
    g.lineWidth = HOLD * 2;
    return g.isPointInStroke(now.band, X, Y) ? now : null;
  }
  const inColumn = (x: number) => x - list.getBoundingClientRect().left >= cx;
  function look() {
    const p = at && W ? find(...at) : null,
      key = p?.key ?? null,
      hand = p && p.see < 0.95 && inColumn(at![0]) ? 'pointer' : '';
    if (list.style.cursor !== hand) list.style.cursor = hand;
    if (key === over) return;
    over = key;
    canvas.dataset.over = key ?? '';
    run.wake();
  }

  const run = loop(list, frame);
  const size = new ResizeObserver(measure);
  size.observe(list);
  const scrolled = () => run.wake();
  // 立柱上的一段可能属于还没滚进来的来源，点它就滚过去。
  const seek = (e: MouseEvent) => {
    const p = inColumn(e.clientX) ? find(e.clientX, e.clientY) : null;
    if (!p || p.see > 0.95) return;
    const r = list.getBoundingClientRect(),
      n = p.node.getBoundingClientRect();
    list.scrollBy({ top: n.top - r.top - (H - n.height) / 2, behavior: calm() ? 'auto' : 'smooth' });
  };
  // 鼠标位置记在整页上：图表滚到鼠标下面时，也能按最后的位置重新判断。
  const move = (e: PointerEvent) => {
    at = e.pointerType === 'touch' ? null : [e.clientX, e.clientY];
    look();
  };
  // 外层页面滚动时鼠标没动，浏览器不会补发移动事件。
  const outer = (e: Event) => {
    if (at && e.target !== list && (e.target as Node).contains(list)) look();
  };
  const leave = () => {
    at = null;
    look();
  };
  list.addEventListener('scroll', scrolled, { passive: true });
  list.addEventListener('click', seek);
  document.addEventListener('pointermove', move, { passive: true });
  document.addEventListener('scroll', outer, { capture: true, passive: true });
  root.addEventListener('pointerleave', leave);
  window.addEventListener('blur', leave);

  return {
    sync,
    stop() {
      run.stop();
      size.disconnect();
      document.removeEventListener('pointermove', move);
      document.removeEventListener('scroll', outer, { capture: true });
      root.removeEventListener('pointerleave', leave);
      window.removeEventListener('blur', leave);
    },
  };
}
