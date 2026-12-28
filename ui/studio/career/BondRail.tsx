import { useLayoutEffect, useRef } from 'preact/hooks';
import { calm } from './motion';
import { clamp, mix, smooth, white } from './palette';
import { bondUrl } from './Visuals';

interface Item {
  id: string;
  name: string;
}

/** 盟约滑轨：点、拖、滚轮、方向键都能换盟约。放得下时全部带名称，放不下只有选中的带。 */
export function BondRail({ list, value, pick }: { list: Item[]; value?: string; pick: (id: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const rail = useRef<ReturnType<typeof createRail>>(undefined);
  const choose = useRef<(i: number) => void>(() => {});
  choose.current = (i) => pick(list[i].id);
  const at = Math.max(0, list.findIndex((b) => b.id === value));
  useLayoutEffect(() => {
    const made = (rail.current = createRail(host.current!, (i) => choose.current(i)));
    return () => made.stop();
  }, []);
  useLayoutEffect(() => rail.current!.sync(list.map((b) => b.id + b.name).join('|'), at), [list, at]);
  return (
    <div ref={host} class="pk" role="group" aria-label="选择盟约">
      <div class="pk-view">
        <canvas aria-hidden="true" />
        <i class="pk-on" />
        <div class="pk-in">
          {list.map((b, i) => (
            <button key={b.id} type="button" class="pk-i" data-i={i} aria-label={b.name} aria-pressed={i === at} tabIndex={i === at ? 0 : -1}>
              <span class="pk-ic">
                <img src={bondUrl(b.id)} alt="" draggable={false} />
                <img class="hot" src={bondUrl(b.id)} alt="" draggable={false} />
              </span>
              <b>{b.name}</b>
              <em>{b.name}</em>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const HEIGHT = 48;
// 页面正在滚动时，滚轮经过滑轨不算切换。
let paged = 0;
addEventListener('wheel', (e) => (e.target as Element).closest?.('.pk') || (paged = e.timeStamp), { capture: true, passive: true });

interface Drag {
  /** 按住的是滑块还是轨道 */
  car: boolean;
  x: number;
  now: number;
  off: number;
  grab: number;
  px: number;
  t: number;
  v: number;
  id: number;
}

/** pos 是滑块停在第几个盟约，off 是轨道滚出去多少，两个量各走各的。 */
function createRail(el: HTMLElement, choose: (index: number) => void) {
  const view = el.firstElementChild as HTMLElement,
    canvas = view.querySelector('canvas')!,
    on = view.querySelector<HTMLElement>('.pk-on')!,
    g = canvas.getContext('2d')!,
    head = el.parentElement!;
  let items: Array<{ el: HTMLElement; name: HTMLElement; size: [narrow: number, wide: number] }> = [];
  let sig = '',
    n = 0,
    cur = 0,
    pos = 0,
    vel = 0,
    target = 0,
    off = 0,
    slide = 0;
  /** 轨道要滚到的位置，null 表示不用滚 */
  let to: number | null = null;
  let W = 0,
    sum = 0,
    avail = 400,
    full = true,
    frame = 0,
    last = 0,
    wheeled = 0,
    moved = false;
  let drag: Drag | null = null;
  const ink = getComputedStyle(el).getPropertyValue('--action').trim();
  const over = () => Math.max(0, sum - W);

  /** 滑块在 p 处时，每个盟约的左边界、宽度和选中程度 */
  function place(p: number) {
    const q = clamp(p, 0, n - 1),
      x: number[] = [],
      w: number[] = [],
      f: number[] = [];
    let s = 0;
    for (let i = 0; i < n; i++) {
      const near = Math.max(0, 1 - Math.abs(i - q));
      f.push(near);
      w.push(mix(items[i].size[0], items[i].size[1], near));
      x.push(s);
      s += w[i];
    }
    const a = Math.floor(q),
      b = Math.min(n - 1, a + 1),
      t = q - a;
    return { x, w, f, sum: s + 10, cx: mix(x[a], x[b], t) + (p - q) * 22, cw: mix(w[a], w[b], t) };
  }

  /** 放得下就全部带名称（先收紧留白），放不下只留图标，图标也放不下就让轨道滚动。 */
  function measure() {
    el.classList.add('measure');
    const wide = items.map((it) => it.name.offsetWidth + 1);
    el.classList.remove('measure');
    avail = Math.max(160, head.clientWidth - head.querySelector('h2')!.offsetWidth - 48);
    const text = wide.reduce((s, w) => s + w, 0);
    let pad = 14;
    const gap = () => (pad > 10 ? 8 : 6),
      all = () => text + n * (20 + gap() + 2 * pad) + 10;
    while (pad > 7 && all() > avail) pad--;
    full = all() <= avail;
    if (full)
      items.forEach((it, i) => {
        const w = 20 + gap() + wide[i] + 2 * pad;
        it.size = [w, w];
      });
    else {
      pad = 13;
      const big = 20 + 8 + Math.max(...wide) + 26,
        fit = (avail - 10 - big) / Math.max(1, n - 1);
      let pitch = Math.min(42, Math.floor(fit));
      // 要滚动时，让右边缘正好切在一个图标中间，露出半个。
      if (fit < 32) pitch = clamp((avail - big) / (Math.floor((avail - big) / 38) + 0.5), 34, 42);
      items.forEach((it, i) => (it.size = [pitch, 20 + 8 + wide[i] + 26]));
      el.style.setProperty('--pl', (pitch - 20) / 2 + 'px');
    }
    el.style.setProperty('--pad', pad + 'px');
    el.style.setProperty('--gap', gap() + 'px');
    el.classList.toggle('small', !full);
  }

  function draw() {
    if (!n) return;
    const l = place(pos);
    sum = l.sum;
    W = Math.min(sum, avail);
    const max = over(),
      o = off < 0 ? off * 0.35 : off > max ? max + (off - max) * 0.35 : off;
    items.forEach((it, i) => {
      it.el.style.cssText = `left:${(l.x[i] - o).toFixed(1)}px;width:${l.w[i].toFixed(1)}px;--f:${smooth(l.f[i]).toFixed(3)};--light-x:${(l.cx - l.x[i]).toFixed(2)}px;--light-w:${l.cw.toFixed(2)}px`;
      it.el.classList.toggle('tiny', !full && l.f[i] < 0.5);
    });
    on.style.transform = `translateX(${(l.cx - o).toFixed(1)}px)`;
    on.style.width = l.cw.toFixed(1) + 'px';
    el.style.width = W.toFixed(1) + 'px';
    el.classList.toggle('cut', max > 1);
    view.style.setProperty('--fl', clamp(o, 0, 40).toFixed(1) + 'px');
    view.style.setProperty('--fr', clamp(max - o, 0, 40).toFixed(1) + 'px');
    const c = l.cx - o + l.cw / 2;
    el.dataset.away = c < 8 ? 'l' : c > W - 8 ? 'r' : '';
    scale(l, o);
  }
  /** 轨道和刻度跟着一起滚；离滑块越近，刻度越高越亮。 */
  function scale(l: ReturnType<typeof place>, o: number) {
    const r = window.devicePixelRatio || 1,
      w = Math.round(W * r),
      h = HEIGHT * r;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = W + 'px';
    }
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, W, HEIGHT);
    const mid = l.cx - o + l.cw / 2,
      px = 1 / r,
      end = sum - 1 - o,
      y = 16 - px / 2;
    const bar = (x: number, top: number, tall: number, color: string, alpha: number) => {
      g.globalAlpha = alpha;
      g.fillStyle = color;
      g.fillRect(Math.round(x * r) / r, top, Math.max(px, 1), tall);
    };
    const seg = (a: number, b: number) => {
      if (b - a > 1) g.fillRect(a, y, b - a, px * Math.max(1, Math.round(r * 0.75)));
    };
    g.fillStyle = white(0.2);
    let from = -2 - o;
    for (let i = 0; i < n; i++) {
      const c = l.x[i] - o + l.w[i] / 2,
        half = mix(full ? l.w[i] / 2 - 2 : 13, l.w[i] / 2, l.f[i]);
      seg(from, c - half);
      from = c + half;
    }
    seg(from, end);
    bar(end, 12, 8, '#fff', 0.42);
    for (let x = end; x > 0; x -= 6) {
      if (x > W) continue;
      const d = (x - mid) / Math.max(26, l.cw * 0.42),
        b = Math.exp(-d * d);
      bar(x, 35, 3 + 6 * b, b > 0.12 ? ink : '#fff', 0.17 + 0.58 * b);
    }
    g.globalAlpha = 1;
  }

  function step(now: number) {
    const dt = Math.min(0.032, (now - last) / 1000 || 0.016),
      max = over();
    last = now;
    let busy = false;
    if (drag?.car && moved) {
      // 滑块拖到边上：轨道自己往前滚。
      const u = drag.now - view.getBoundingClientRect().left,
        push = max ? clamp((u - W + 72) / 60, 0, 1.7) - clamp((72 - u) / 60, 0, 1.7) : 0,
        next = clamp(off + push * 460 * dt, 0, max);
      if (next !== off) {
        off = next;
        busy = true;
      }
      // 前面还有内容时，滑块停在淡出区里侧；到头了才能贴边。
      const room = place(pos).cw / 2 + 28,
        lo = off > 0 ? Math.min(room, off) : -1e4,
        hi = max - off > 0 ? W - Math.min(room, max - off) : 1e4;
      target = solve(clamp(u - drag.grab, lo, Math.max(lo, hi)) + off);
      select(clamp(Math.round(target), 0, n - 1));
      pos += (target - pos) * (1 - Math.exp(-dt * 28));
      vel = 0;
      if (Math.abs(target - pos) > 0.002) busy = true;
    } else {
      vel += (230 * (target - pos) - 25 * vel) * dt;
      pos += vel * dt;
      if (Math.abs(target - pos) < 0.002 && Math.abs(vel) < 0.02) {
        pos = target;
        vel = 0;
      } else busy = true;
    }
    if (!drag) {
      if (to === null && (off < 0 || off > max)) {
        to = clamp(off, 0, max);
        slide = 0;
      }
      if (to !== null) {
        const t = clamp(to, 0, max);
        off += (t - off) * (1 - Math.exp(-dt * 13));
        if (Math.abs(t - off) < 0.3) {
          off = t;
          to = null;
        } else busy = true;
      } else if (Math.abs(slide) > 12) {
        off += slide * dt;
        slide *= Math.exp(-dt * 4.5);
        busy = true;
      } else slide = 0;
    }
    draw();
    frame = busy ? requestAnimationFrame(step) : 0;
  }
  function run() {
    if (calm() && !drag) {
      pos = target;
      vel = slide = 0;
      if (to !== null) {
        draw();
        off = clamp(to, 0, over());
        to = null;
      }
      return draw();
    }
    if (!frame) {
      last = performance.now();
      frame = requestAnimationFrame(step);
    }
  }
  const select = (i: number) => {
    if (i === cur) return;
    cur = i;
    choose(i);
  };
  /** 选中的盟约要整个露出来，两边再各露一点邻居。 */
  const reveal = () => {
    const l = place(cur),
      a = l.cx - 60,
      b = l.cx + l.cw + 60 - W,
      base = to ?? off;
    slide = 0;
    to = a < base ? a : b > base ? b : to;
    if (to !== null) to = clamp(to, 0, Math.max(0, l.sum - W));
  };
  const go = (i: number) => {
    target = i;
    select(i);
    reveal();
    run();
  };
  /** 滑块中心落在轨道的 x 处时，pos 是多少。展开的宽度会跟着变，所以用二分。 */
  function solve(x: number) {
    const center = (q: number) => {
      const l = place(q);
      return l.cx + l.cw / 2;
    };
    let a = 0,
      b = n - 1;
    for (let i = 0; i < 22; i++) {
      const m = (a + b) / 2;
      if (center(m) < x) a = m;
      else b = m;
    }
    const m = (a + b) / 2;
    return m + (m < 0.01 ? clamp((x - center(0)) / 90, -0.4, 0) : m > n - 1.01 ? clamp((x - center(n - 1)) / 90, 0, 0.4) : 0);
  }
  /** 不带动画，直接停到当前盟约 */
  function settle() {
    pos = target = cur;
    vel = slide = 0;
    to = null;
    draw();
    reveal();
    if (to !== null) off = to;
    to = null;
    off = clamp(off, 0, over());
    draw();
  }

  el.addEventListener('pointerdown', (e) => {
    if (e.button || !n) return;
    const c = on.getBoundingClientRect(),
      inside = e.clientX >= c.left && e.clientX <= c.right;
    // 按住滑块是切换；轨道放不下时，按住别处是滚动。
    drag = { car: inside || !over(), x: e.clientX, now: e.clientX, off, grab: inside ? e.clientX - (c.left + c.width / 2) : 0, px: e.clientX, t: e.timeStamp, v: 0, id: e.pointerId };
    moved = false;
    if (!drag.car) {
      slide = 0;
      to = null;
    }
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!moved) {
      if (Math.abs(e.clientX - drag.x) < 4) return;
      moved = true;
      to = null;
      el.setPointerCapture(drag.id);
      el.dataset.drag = '';
    }
    const dt = e.timeStamp - drag.t;
    if (dt > 0) {
      drag.v = 0.6 * drag.v + (0.4 * (e.clientX - drag.px)) / dt;
      drag.px = e.clientX;
      drag.t = e.timeStamp;
    }
    drag.now = e.clientX;
    if (!drag.car) off = drag.off - (e.clientX - drag.x);
    run();
  });
  const up = (e: PointerEvent) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    delete el.dataset.drag;
    if (!moved) return;
    if (d.car) {
      target = clamp(Math.round(target), 0, n - 1);
      select(target);
      reveal();
    } else {
      const max = over();
      off = off < 0 ? off * 0.35 : off > max ? max + (off - max) * 0.35 : off;
      slide = e.timeStamp - d.t > 80 ? 0 : clamp(-d.v * 1000, -2400, 2400);
    }
    run();
    // 拖完松手紧跟着的那次点击不算。
    setTimeout(() => (moved = false));
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('.pk-i');
    if (b && !moved) go(Number(b.dataset.i));
  });
  el.addEventListener(
    'wheel',
    (e) => {
      const max = over(),
        d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * (e.deltaMode ? 32 : 1);
      if (!max || e.ctrlKey || !d) return;
      if (e.timeStamp - paged < 250) return void (paged = e.timeStamp);
      const base = clamp(to ?? off, 0, max),
        next = clamp(base + d, 0, max);
      // 已经到头，再滚就交给页面。
      if (next === base && e.timeStamp - wheeled > 350) return;
      e.preventDefault();
      wheeled = e.timeStamp;
      slide = 0;
      to = next;
      run();
    },
    { passive: false },
  );
  el.addEventListener('keydown', (e) => {
    const t = { ArrowLeft: cur - 1, ArrowRight: cur + 1, Home: 0, End: n - 1 }[e.key];
    if (t === undefined) return;
    e.preventDefault();
    const i = clamp(t, 0, n - 1);
    go(i);
    items[i].el.focus({ preventScroll: true });
  });
  el.addEventListener('dragstart', (e) => e.preventDefault());

  const fit = () => {
    if (!n || !head.clientWidth) return;
    measure();
    settle();
  };
  const size = new ResizeObserver(fit);
  size.observe(head);
  document.fonts?.ready.then(fit);

  return {
    sync(next: string, index: number) {
      if (next !== sig) {
        sig = next;
        items = [...view.querySelectorAll<HTMLElement>('.pk-i')].map((node) => ({ el: node, name: node.querySelector('b')!, size: [0, 0] }));
        n = items.length;
        cur = index;
        off = 0;
        drag = null;
        measure();
        settle();
      } else if (index !== cur && !drag) {
        cur = target = index;
        reveal();
        run();
      }
    },
    stop() {
      cancelAnimationFrame(frame);
      size.disconnect();
    },
  };
}
