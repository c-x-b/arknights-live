import { elapsed, type EntryPlan } from './entry';
import { calm, loop } from './motion';
import { clamp, mix, tint } from './palette';

/** 弹簧间距、最高水位、流速、波幅、搅动上限 */
const STEP = 3,
  FULL = 0.95,
  SPEED = 2.6,
  AMP = 0.4,
  STIR = 1.6;

type Box = [x0: number, y0: number, x1: number, y1: number];
interface Tank {
  box: HTMLElement;
  canvas: HTMLCanvasElement;
  g: CanvasRenderingContext2D;
  /** 伤害占最高干员的比例 */
  fill: number;
  w: number;
  h: number;
  ratio: number;
  /** 在整页里的横坐标，波浪按它算，会从第一格一路传到最后一格 */
  left: number;
  level: number;
  rise: number;
  y: number[];
  v: number[];
  push: number;
  at: number;
  seed: number;
  words: Box[];
  /** 文字变过，需要重新量位置 */
  stale: boolean;
}
export interface Water {
  /** 阵容重画之后调用：接上新的卡片和水位 */
  sync(): void;
  /** 放空重新注水 */
  refill(): void;
  stop(): void;
}

/** 一排干员的伤害水面。水位是伤害占最高干员的比例，水面是一排互相牵着的小弹簧。 */
export function createWater(row: HTMLElement, plan: () => EntryPlan): Water {
  const tanks = new Map<Element, Tank>();
  let clock = 0,
    measured = 0;

  const size = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const t = tanks.get(target);
      if (!t || !t.box.clientWidth) continue;
      t.w = t.box.clientWidth;
      t.h = t.box.clientHeight;
      t.ratio = window.devicePixelRatio || 1;
      t.left = t.box.getBoundingClientRect().left;
      t.canvas.width = Math.round(t.w * t.ratio);
      t.canvas.height = Math.round(t.h * t.ratio);
      const n = Math.ceil(t.w / STEP) + 1;
      if (t.y.length !== n) {
        t.y = Array(n).fill(0);
        t.v = Array(n).fill(0);
      }
      t.stale = true;
      // 改尺寸会清空画布，同一帧里补画，不会闪。
      draw(t);
    }
    run.wake();
  });
  const text = new MutationObserver((changes) => {
    for (const c of changes) {
      const el = c.target instanceof Element ? c.target : c.target.parentElement;
      const t = tanks.get(el?.closest('.op-data') as Element);
      if (t) t.stale = true;
    }
    run.wake();
  });
  text.observe(row, { subtree: true, childList: true, characterData: true });

  const run = loop(row, (dt, now) => {
    const { water, flood } = plan(),
      past = elapsed(plan());
    const still = calm();
    if (!still && past < water) return true;
    // 换对局时水涨得快一些，和其他数据一起到位。
    dt *= past < 1100 ? flood : 1;
    clock += dt * SPEED;
    const measure = now - measured > 150;
    if (measure) measured = now;
    for (const t of tanks.values()) {
      if (!t.w) continue;
      if (t.stale && (measure || still)) locate(t);
      if (still) {
        t.level = goal(t);
        t.rise = 0;
        t.y.fill(0);
      } else move(t, dt);
      draw(t);
    }
    return !still && tanks.size > 0;
  });

  const goal = (t: Tank) => (t.fill ? Math.max(3, t.fill * FULL * t.h) : 0);

  function move(t: Tank, dt: number) {
    const n = t.y.length,
      to = goal(t);
    // 水位：快到时减速；上升越快，水面晃得越厉害。
    t.rise += (64 * (to - t.level) - 15 * t.rise) * dt;
    t.level += t.rise * dt;
    if (Math.abs(to - t.level) < 0.05 && Math.abs(t.rise) < 0.3) {
      t.level = to;
      t.rise = 0;
    }
    const slosh = clamp(t.rise * 0.045, -11, 11) * (0.35 + AMP);
    // 鼠标搅动：起伏越接近上限，推得越轻。
    if (t.push) {
      for (let i = 0; i < n; i++) {
        const d = (i * STEP - t.at) / 9;
        t.v[i] += t.push * STIR * 3.6 * Math.exp(-d * d) * Math.max(0, 1 - Math.hypot(t.y[i], t.v[i] / 30) / (STIR * 1.15));
      }
      t.push = 0;
    }
    const q = (dt * 1.7) / 4;
    for (let pass = 0; pass < 4; pass++) {
      let mean = 0;
      for (let i = 0; i < n; i++) {
        const a = t.y[Math.max(0, i - 1)],
          b = t.y[Math.min(n - 1, i + 1)];
        t.v[i] += (1500 * (a + b - 2 * t.y[i]) - 26 * t.y[i] - 2.6 * t.v[i]) * q + slosh * Math.sin((i / n) * 7 + t.seed + clock * 3) * q * 26;
      }
      for (let i = 0; i < n; i++) {
        t.y[i] = clamp(t.y[i] + t.v[i] * q, -16, 16);
        mean += t.y[i];
      }
      mean /= n;
      for (let i = 0; i < n; i++) t.y[i] -= mean;
    }
  }

  function draw(t: Tank) {
    const { g, w, h, level } = t;
    g.setTransform(t.ratio, 0, 0, t.ratio, 0, 0);
    g.clearRect(0, 0, w, h);
    if (level < 0.2) return;
    const n = t.y.length,
      room = Math.min(1, level / 12),
      big = calm() ? 0 : 5.2 * AMP * room,
      y = h - level;
    const trace = () => {
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const x = Math.min(w, i * STEP),
          page = t.left + x;
        const wave = big * (0.62 * Math.sin(page / 23 + clock * 1.7) + 0.38 * Math.sin(page / 11 - clock * 2.3));
        g[i ? 'lineTo' : 'moveTo'](x, y - wave - t.y[i] * room);
      }
    };
    const close = () => {
      g.lineTo(w, h);
      g.lineTo(0, h);
      g.closePath();
    };
    const body = g.createLinearGradient(0, y - 2, 0, h);
    body.addColorStop(0, tint(39, 62));
    body.addColorStop(Math.min(0.9, 18 / (level + 2)), tint(37, 55));
    body.addColorStop(1, tint(30, 44));
    trace();
    close();
    g.fillStyle = body;
    g.fill();
    // 水下两道慢慢晃的斜光，越深越淡。
    if (level > 14) {
      g.save();
      trace();
      close();
      g.clip();
      for (let i = 0; i < 2; i++) {
        const x = w * (0.3 + 0.42 * i) + Math.sin(clock * 0.6 + i * 2.4 + t.seed) * w * 0.12,
          s = 6 + 5 * i;
        const light = g.createLinearGradient(0, y, 0, Math.min(h, y + 46));
        light.addColorStop(0, tint(56, 76, 0.15));
        light.addColorStop(1, tint(56, 76, 0));
        g.fillStyle = light;
        g.beginPath();
        g.moveTo(x, y - 6);
        g.lineTo(x + s, y - 6);
        g.lineTo(x + s - 18, h);
        g.lineTo(x - s - 18, h);
        g.closePath();
        g.fill();
      }
      g.restore();
    }
    // 水面的亮线
    trace();
    g.lineJoin = 'round';
    g.strokeStyle = crest(t, y, 0.22, 72);
    g.lineWidth = 4;
    g.stroke();
    g.strokeStyle = crest(t, y, 0.92, 78);
    g.lineWidth = 1.3;
    g.stroke();
  }

  /** 亮线从文字背后经过时变暗，免得把字划掉。 */
  function crest(t: Tank, y: number, alpha: number, light: number) {
    let lo = 0,
      hi = 0,
      k = 0,
      swing = 0;
    for (const v of t.y) swing = Math.max(swing, Math.abs(v));
    for (const [x0, y0, x1, y1] of t.words) {
      const p = clamp((Math.min(y - y0, y1 - y) + swing) / 5 + 1, 0, 1);
      if (p > k) [k, lo, hi] = [p, x0, x1];
    }
    if (!k) return tint(light, 98, alpha);
    const c = t.g.createLinearGradient(0, 0, t.w, 0),
      at = (x: number) => clamp(x / t.w, 0, 1),
      full = tint(light, 98, alpha),
      dim = tint(light, 98, alpha * mix(1, 0.08, k));
    c.addColorStop(0, lo > 10 ? full : dim);
    c.addColorStop(at(lo - 12), full);
    c.addColorStop(at(lo - 2), dim);
    c.addColorStop(at(hi + 2), dim);
    c.addColorStop(at(hi + 12), full);
    return c;
  }
  /** 量出每行字的位置 */
  function locate(t: Tank) {
    const box = t.box.getBoundingClientRect();
    t.left = box.left;
    t.stale = false;
    t.words = [...t.box.children]
      .filter((el) => el !== t.canvas)
      .map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const r = range.getBoundingClientRect();
        return [r.left - box.left, r.top - box.top, r.right - box.left, r.bottom - box.top];
      });
  }

  // 鼠标划过水面时把水推开。只记方向和快慢，力在下一帧统一加，和鼠标每秒报几次位置无关。
  let last: { t: Tank; x: number; y: number } | null = null;
  const stir = (e: PointerEvent) => {
    const t = e.buttons || calm() ? undefined : tanks.get((e.target as Element).closest('.op-data') as Element);
    if (!t) return void (last = null);
    const box = t.box.getBoundingClientRect(),
      x = e.clientX - box.left,
      y = e.clientY - box.top;
    if (last?.t === t) {
      const near = Math.exp(-(((y - (t.h - t.level)) / 18) ** 2));
      t.at = x;
      t.push = clamp(t.push + (Math.abs(x - last.x) * 0.4 - (y - last.y)) * near, -5, 5);
    }
    last = { t, x, y };
  };
  const leave = () => (last = null);
  row.addEventListener('pointermove', stir);
  row.addEventListener('pointerleave', leave);

  return {
    sync() {
      const boxes = new Set<Element>(row.querySelectorAll('.op-data'));
      for (const [box] of tanks)
        if (!boxes.has(box)) {
          size.unobserve(box);
          tanks.delete(box);
        }
      for (const box of boxes as Set<HTMLElement>) {
        let t = tanks.get(box);
        if (!t) {
          const canvas = box.querySelector('canvas')!;
          t = { box, canvas, g: canvas.getContext('2d')!, fill: 0, w: 0, h: 0, ratio: 1, left: 0, level: 0, rise: 0, y: [], v: [], push: 0, at: 0, seed: tanks.size * 1.7, words: [], stale: true };
          tanks.set(box, t);
          size.observe(box);
        }
        t.fill = Number(box.dataset.fill) || 0;
      }
      run.wake();
    },
    refill() {
      for (const t of tanks.values()) {
        t.level = t.rise = 0;
        t.y.fill(0);
        t.v.fill(0);
      }
      run.wake();
    },
    stop() {
      run.stop();
      size.disconnect();
      text.disconnect();
      row.removeEventListener('pointermove', stir);
      row.removeEventListener('pointerleave', leave);
    },
  };
}
