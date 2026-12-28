import { elapsed, type EntryPlan } from './entry';
import { loop } from './loop';
import { calm } from './motion';
import { clamp, mix, smooth, tint, white } from './palette';

const TAU = Math.PI * 2,
  TOP = -Math.PI / 2;
/** 画布比区域每边多出的像素，发光不会被切掉；圆盘下面留给文字的高度 */
const EDGE = 16,
  TEXT = 78;
const SPEED = 2.6,
  WAVE = 0.7;

interface Item {
  face: HTMLElement;
  /** 选中和没选中时的两套文字，滑动时交叉淡入淡出 */
  big: HTMLElement;
  small: HTMLElement;
  hit: HTMLElement;
  /** 圆环从哪里走到哪里、现在在哪里 */
  from: number;
  ring: number;
  v: number;
  /** 鼠标在上面的程度 */
  warm: number;
}
export interface Dials {
  sync(match: string, rings: number[], current: number): void;
  hover(index: number): void;
  stop(): void;
}

/** 首领圆盘：一百格刻度是全队，亮几格就是占百分之几；取景框停在选中的那一回合上。 */
export function createDials(host: HTMLElement, plan: () => EntryPlan): Dials {
  const canvas = host.querySelector('canvas')!,
    g = canvas.getContext('2d')!;
  let items: Item[] = [],
    match = '';
  let current = 0,
    over = -1;
  // 取景框的位置和速度，0 是第一个圆盘，1 是第二个
  let pos = 0,
    speed = 0,
    due = false,
    ping = 1;
  let grow = 1,
    sway = 0;
  let W = 0,
    H = 0,
    ratio = 1;

  // 位置多数时候不变，只在变了时才写，不让浏览器每帧重排。
  const written = new WeakMap<HTMLElement, Record<string, string>>();
  const put = (el: HTMLElement, name: string, value: string) => {
    let was = written.get(el);
    if (!was) written.set(el, (was = {}));
    if (was[name] === value) return;
    was[name] = value;
    el.style.setProperty(name, value);
  };
  const box = (el: HTMLElement, x: number, y: number, w: number, h: number) => {
    put(el, 'left', x.toFixed(1) + 'px');
    put(el, 'top', y.toFixed(1) + 'px');
    put(el, 'width', w.toFixed(1) + 'px');
    put(el, 'height', h.toFixed(1) + 'px');
  };
  const label = (el: HTMLElement, x: number, y: number, alpha: number) => {
    put(el, 'transform', `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`);
    put(el, 'opacity', alpha.toFixed(3));
    put(el, 'visibility', alpha < 0.01 ? 'hidden' : 'visible');
  };
  const arc = (x: number, y: number, r: number, from: number, to: number, width: number, color: string) => {
    g.lineWidth = width;
    g.strokeStyle = color;
    g.beginPath();
    g.arc(x, y, r, from, to);
    g.stroke();
  };
  const glow = (color: string, blur: number) => {
    g.shadowColor = color;
    g.shadowBlur = blur * ratio;
  };
  const near = (i: number) => Math.max(0, 1 - Math.abs(i - clamp(pos, 0, items.length - 1)));

  function ticks(it: Item, x: number, y: number, R: number, on: number) {
    g.fillStyle = '#101010';
    g.beginPath();
    g.arc(x, y, R, 0, TAU);
    g.fill();
    arc(x, y, R - 0.5, 0, TAU, 1, white(0.16));
    const mine = it.v * 100,
      whole = Math.floor(mine + 0.001),
      wide = (TAU * R * 0.9) / 100;
    const line = (k: number, a: number, b: number) => {
      const t = TOP + ((k + 0.5) / 100) * TAU,
        c = Math.cos(t) * R,
        s = Math.sin(t) * R;
      g.moveTo(x + c * a, y + s * a);
      g.lineTo(x + c * b, y + s * b);
    };
    g.lineWidth = wide * 0.42;
    g.strokeStyle = white(0.13);
    g.beginPath();
    for (let k = Math.ceil(mine - 0.001); k < 100; k++) line(k, 0.85, 0.94);
    g.stroke();
    g.save();
    glow(tint(76, 100, 0.9), 2 + 6 * on);
    // 没选中的那个，黄色收暗一档。
    g.strokeStyle = tint(Math.round(mix(66, 84, on)), Math.round(mix(76, 100, on)));
    g.lineWidth = wide * 0.62;
    g.beginPath();
    for (let k = 0; k < whole; k++) line(k, 0.79 - 0.018 * WAVE * on * Math.sin(sway - k * 0.3), 0.955);
    g.stroke();
    const rest = mine - whole;
    if (rest > 0.02) {
      g.globalAlpha = 0.4 + 0.6 * rest;
      g.beginPath();
      line(whole, 0.79, 0.955);
      g.stroke();
    }
    g.restore();
  }

  function draw() {
    const n = items.length;
    if (!n || !W) return;
    g.setTransform(ratio, 0, 0, ratio, EDGE * ratio, EDGE * ratio);
    g.clearRect(-EDGE, -EDGE, W + 2 * EDGE, H + 2 * EDGE);
    const D = Math.min(H - TEXT, W * (n > 1 ? 0.46 : 0.6), 138),
      y0 = (H - D - TEXT) / 2 + 2,
      col = W / n,
      shown = 1 - (1 - grow) ** 3;
    items.forEach((it, i) => {
      const f = near(i),
        on = smooth(f),
        z = D * mix(0.74, 1, Math.min(1, on + 0.2 * it.warm * (1 - on)));
      const R = z / 2,
        x = col * (i + 0.5),
        y = y0 + D - R,
        face = z * 0.72;
      it.v = mix(it.from, it.ring, shown);
      box(it.face, x - face / 2, y - face / 2, face, face);
      put(it.face, '--dim', (1 - on).toFixed(3));
      ticks(it, x, y, R, on);
      label(it.big, x, y0 + D + 7, clamp((f - 0.5) * 2.4, 0, 1));
      label(it.small, x, y0 + D + 9, clamp((0.46 - f) * 2.6, 0, 1));
      box(it.hit, col * i, 0, col, H);
    });
    // 取景框从一个圆盘滑到另一个，路上收紧、转四分之一圈。
    const go = Math.sin(Math.PI * (pos - Math.floor(pos))) ** 2,
      X = col * (pos + 0.5) + items.reduce((sum, it, i) => sum + 3 * it.warm * Math.sign(i - current) * near(current), 0),
      Y = y0 + D / 2,
      r = (D / 2 + 6) * (1 - 0.16 * go);
    g.save();
    glow(tint(76, 100, 0.8), 4);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2 + (pos * Math.PI) / 2,
        half = 0.17 + 0.16 * go;
      arc(X, Y, r, a - half, a + half, 2, tint(84, 96));
    }
    g.restore();
    if (ping < 1) {
      const t = 1 - (1 - ping) ** 3;
      arc(col * (current + 0.5), Y, D / 2 + 6 + t * 9, 0, TAU, 1.5 * (1 - t) + 0.3, tint(84, 96, 0.55 * (1 - t)));
    }
  }

  const run = loop(host, (dt, _now, flow) => {
    if (calm()) {
      pos = current;
      speed = 0;
      grow = ping = 1;
      due = false;
      for (const [i, it] of items.entries()) it.warm = +(i === over && i !== current);
      draw();
      return false;
    }
    for (let i = 0; i < 2; i++) {
      speed += ((260 * (current - pos) - 27 * speed) * dt) / 2;
      pos += (speed * dt) / 2;
    }
    if (Math.abs(current - pos) < 0.001 && Math.abs(speed) < 0.01) {
      pos = current;
      speed = 0;
    }
    items.forEach((it, i) => {
      const to = i === over && i !== current ? 1 : 0;
      it.warm += (to - it.warm) * (1 - Math.exp(-14 * dt));
      if (Math.abs(to - it.warm) < 0.005) it.warm = to;
    });
    if (due && Math.abs(current - pos) < 0.06) {
      due = false;
      ping = 0;
    }
    ping = Math.min(1, ping + dt / 0.55);
    sway = (sway + dt * flow * SPEED * 3.2 * (0.15 + 0.85 * WAVE ** 1.5)) % TAU;
    if (grow < 1) grow = clamp((elapsed(plan()) - plan().dial) / plan().ring, 0, 1);
    draw();
    if (!items.length) return false;
    const settled = pos === current && !speed && ping === 1 && grow === 1 && items.every((it) => it.warm === 0 || it.warm === 1);
    return settled ? 'rest' : true;
  });

  const size = new ResizeObserver(() => {
    if (!host.clientWidth) return;
    W = host.clientWidth;
    H = host.clientHeight;
    ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round((W + 2 * EDGE) * ratio);
    canvas.height = Math.round((H + 2 * EDGE) * ratio);
    draw();
    run.wake();
  });
  size.observe(host);

  return {
    sync(id, rings, index) {
      const all = (query: string) => [...host.querySelectorAll<HTMLElement>(query)];
      const faces = all('.bs-f'),
        big = all('.bs-t:not(.min)'),
        small = all('.bs-t.min'),
        hits = all('.bs-hit');
      const keep = items.length === rings.length;
      const changed = id !== match || !keep || rings.some((v, i) => v !== items[i].ring);
      if (changed) {
        const was = keep && !calm() ? items : [];
        items = rings.map((ring, i) => ({ face: faces[i], big: big[i], small: small[i], hit: hits[i], from: was[i]?.v ?? 0, ring, v: was[i]?.v ?? 0, warm: 0 }));
        match = id;
        grow = 0;
        ping = 1;
        due = false;
        current = index;
        if (!keep) {
          pos = current;
          speed = 0;
        }
        draw();
      } else if (index !== current) {
        // 悬停时取景框已经探过去一点，切换时从那里接着走。
        pos += (3 * items[index].warm * Math.sign(index - current)) / ((W || 1) / items.length);
        current = index;
        due = true;
      }
      run.wake();
    },
    hover(index) {
      over = index;
      run.wake();
    },
    stop() {
      run.stop();
      size.disconnect();
    },
  };
}
