import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

/** 系统里关掉了动画时，所有过渡直接到终点。 */
export const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
export const EASE = 'cubic-bezier(.16, 1, .3, 1)';
const easeOut = (t: number) => 1 - (1 - t) ** 4;

/** 时长和延迟；写成函数时，等到真正开始动的那一刻再决定。 */
export type Pace = readonly [ms: number, delay: number];

/** 一组数值从当前位置平滑走到新目标；首次从 0 开始，settled 时首次直接就位。 */
export function useTween(target: number[], pace: Pace | (() => Pace) = [700, 0], settled = false): number[] {
  const now = useRef<number[]>(settled || calm() ? target : target.map(() => 0));
  const [, tick] = useState(0);
  const key = target.join();
  useEffect(() => {
    // 窗口在后台时动画不走，直接给最终数字。
    if (calm() || document.hidden) {
      now.current = target;
      tick((n) => n + 1);
      return;
    }
    const from = target.map((_, i) => now.current[i] ?? 0);
    const [ms, delay] = typeof pace === 'function' ? pace() : pace;
    const start = performance.now() + delay;
    let frame = 0;
    const step = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / ms));
      const k = easeOut(p);
      now.current = target.map((v, i) => (p === 1 ? v : from[i] + (v - from[i]) * k));
      tick((n) => n + 1);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [key]);
  return target.map((_, i) => now.current[i] ?? 0);
}

/** 只属于某一局的状态：换对局的那一次渲染就回到初始值，不会先闪一下上一局的选择。 */
export function useFor<T>(match: string, start: T): [T, (value: T) => void] {
  const own = useRef({ match, value: start });
  const [, draw] = useState(0);
  if (own.current.match !== match) own.current = { match, value: start };
  return [
    own.current.value,
    (value) => {
      own.current = { match, value };
      draw((n) => n + 1);
    },
  ];
}

export interface Loop {
  /** 有东西要动时叫醒；已经在跑就不用管 */
  wake(): void;
  stop(): void;
}
/**
 * 画布的动画循环。step 返回 false 就停下，等下一次 wake。
 * 滚出屏幕、切到棋盘或窗口在后台时自动停，回来再接着走。
 */
export function loop(host: Element, step: (dt: number, now: number) => boolean): Loop {
  let frame = 0,
    last = 0,
    seen = false,
    owed = false;
  const tick = (now: number) => {
    frame = 0;
    const dt = Math.min(0.034, Math.max(0, (now - last) / 1000)) || 0.016;
    last = now;
    if (step(dt, now)) wake();
  };
  const wake = () => {
    if (frame) return;
    owed = !seen || document.hidden;
    if (!owed) frame = requestAnimationFrame(tick);
  };
  const resume = () => {
    if (!owed) return;
    last = performance.now();
    wake();
  };
  const view = new IntersectionObserver((entries) => {
    seen = entries[entries.length - 1].isIntersecting;
    if (seen) resume();
    else if (frame) {
      cancelAnimationFrame(frame);
      frame = 0;
      owed = true;
    }
  });
  view.observe(host);
  document.addEventListener('visibilitychange', resume);
  return {
    wake,
    stop() {
      cancelAnimationFrame(frame);
      view.disconnect();
      document.removeEventListener('visibilitychange', resume);
    },
  };
}

/** 元素的宽高，随窗口变化。 */
export function useSize<T extends HTMLElement>() {
  const host = useRef<T>(null);
  const [[width, height], setSize] = useState([0, 0]);
  useLayoutEffect(() => {
    const node = host.current!;
    const read = () => {
      const w = node.clientWidth,
        h = node.clientHeight;
      if (w && h) setSize((was) => (was[0] === w && was[1] === h ? was : [w, h]));
    };
    const observer = new ResizeObserver(read);
    observer.observe(node);
    read();
    return () => observer.disconnect();
  }, []);
  return [host, width, height] as const;
}

/**
 * 给卡片编号。同一局里编号跟着干员走，换阵容时能滑到新位置；
 * 换对局时第几张还是第几张，只换里面的内容。
 */
export function useSlots(names: string[], match: string) {
  const own = useRef({ match, ids: new Map<string, string>(), shown: [] as string[], next: 0 }).current;
  if (own.match !== match) {
    own.match = match;
    own.ids = new Map(names.map((name, i) => [name, own.shown[i] ?? 'slot' + own.next++]));
  }
  for (const name of names) if (!own.ids.has(name)) own.ids.set(name, 'slot' + own.next++);
  return (own.shown = names.map((name) => own.ids.get(name)!));
}

/**
 * 子元素（带 data-k）换位时滑到新位置，新来的淡入。
 * 用换位前后的序号算位移，窗口缩放不会影响。
 */
export function useShuffle<T extends HTMLElement>(order: string[]) {
  const host = useRef<T>(null);
  const before = useRef<string[] | undefined>(undefined);
  const key = order.join('|');
  useLayoutEffect(() => {
    const prev = before.current;
    before.current = order;
    if (!prev || !host.current || calm()) return;
    const nodes = [...host.current.children] as HTMLElement[];
    nodes.forEach((node, i) => {
      const was = prev.indexOf(node.dataset.k ?? '');
      const slot = nodes[was];
      if (was < 0 || !slot)
        node.animate(
          [
            { opacity: 0, transform: 'translateY(14px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 480, delay: 160 + i * 25, easing: EASE, fill: 'backwards' },
        );
      else if (was !== i)
        node.animate(
          [
            { transform: `translate(${slot.offsetLeft - node.offsetLeft}px, ${slot.offsetTop - node.offsetTop}px)` },
            { transform: 'none' },
          ],
          { duration: 640, easing: EASE },
        );
    });
  }, [key]);
  return host;
}
