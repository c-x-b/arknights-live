import { createContext } from 'preact';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import { calm } from './motion';

/** 入场时间表，单位毫秒，都从这一局出现的那一刻算起。 */
const plans = {
  /** 第一次打开：各区块依次出现 */
  first: { card: 480, gap: 36, water: 80, dial: 80, ring: 860, line: [900, 220], tally: [730, 180], damage: [640, 80], trend: 200, source: 260, cash: 400, team: 500, bottom: 1, flood: 1 },
  /** 换对局：框架已经在了，只让数据接上 */
  again: { card: 260, gap: 16, water: 35, dial: 35, ring: 460, line: [500, 95], tally: [390, 95], damage: [370, 35], trend: 85, source: 120, cash: 175, team: 225, bottom: 0.67, flood: 1.85 },
} as const;

export type EntryPlan = (typeof plans)['first' | 'again'] & { fresh: boolean; start: number };
const make = (fresh: boolean): EntryPlan => ({ ...plans[fresh ? 'first' : 'again'], fresh, start: performance.now() });
export const elapsed = (plan: EntryPlan) => performance.now() - plan.start;

const Context = createContext<EntryPlan>(make(true));
export const EntryProvider = Context.Provider;
export const useEntryPlan = () => useContext(Context);

/** 刚出现或刚换对局时按时间表走，其余时候用数字自己的节奏。 */
export function pace(plan: EntryPlan, part: 'line' | 'tally' | 'damage', ms: number, delay = 0): readonly [number, number] {
  return elapsed(plan) < 350 ? plan[part] : [ms, delay];
}

/** 每一局一份时间表；第一次打开时顺带把各区块依次淡入。 */
export function useEntry(match: string) {
  const opened = useRef(false);
  const view = useRef<HTMLDivElement>(null);
  const plan = useMemo(() => make(!opened.current), [match]);
  useLayoutEffect(() => {
    opened.current = true;
    plan.start = performance.now();
    const root = view.current;
    if (!root || !plan.fresh || calm()) return;
    const running: Animation[] = [];
    const fade = (query: string, delay: number, duration: number, rise = 0) =>
      root.querySelectorAll(query).forEach((el) =>
        running.push(
          el.animate(
            [
              { opacity: 0, translate: `0 ${rise}px` },
              { opacity: 1, translate: '0 0' },
            ],
            { duration, delay, fill: 'backwards', easing: 'cubic-bezier(.2,.72,.22,1)' },
          ),
        ),
      );
    root.querySelectorAll('.op').forEach((el, i) =>
      running.push(
        el.animate(
          [
            { opacity: 0, transform: 'translateY(16px)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: plan.card, delay: plan.gap * i, fill: 'backwards', easing: 'cubic-bezier(.16, 1, .3, 1)' },
        ),
      ),
    );
    fade('.squad .sec-head', 0, 180);
    fade('.result', plan.dial, 300, 4);
    fade('.flow-trend', plan.trend, 325, 6);
    fade('.origin', plan.source, 290, 6);
    fade('.cash .sec-head', plan.cash, 155);
    fade('.team .sec-head', plan.team, 140);
    return () => running.forEach((a) => a.cancel());
  }, [plan]);
  return [view, plan] as const;
}

/** 资金和队友：标题一直在，内容第一次滚到时才播入场，只播一次。 */
export function useSectionEntry(kind: 'cash' | 'team') {
  const host = useRef<HTMLElement>(null);
  const plan = useRef(useEntryPlan());
  plan.current = useEntryPlan();
  useEffect(() => {
    const panel = host.current!;
    const running: Animation[] = [];
    if (calm()) return panel.removeAttribute('data-wait');
    const view = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting && e.intersectionRatio >= 0.19)) return;
        view.disconnect();
        const { bottom, [kind]: at } = plan.current;
        const past = elapsed(plan.current);
        // 首屏就看得见时，接在整页入场的后面。
        const together = past < at + 145;
        const base = together ? Math.max(0, at - past) : 0,
          scale = together ? bottom : 1;
        const play = (el: Element | null | undefined, keys: Keyframe[], duration: number, delay: number, easing: string) => {
          if (el) running.push(el.animate(keys, { duration: duration * scale, delay: base + delay * scale, fill: 'backwards', easing }));
        };
        const fade = (el: Element | null | undefined, delay: number, duration: number, rise = 0) =>
          play(el, [{ opacity: 0, translate: `0 ${rise}px` }, { opacity: 1, translate: '0 0' }], duration, delay, 'cubic-bezier(.22,.75,.26,1)');
        panel.removeAttribute('data-wait');
        if (kind === 'team') {
          fade(panel.querySelector('thead'), 25, 155);
          panel.querySelectorAll('tbody tr').forEach((row, i) => fade(row, 74 + 48 * i, 203, 5));
          return;
        }
        for (const side of panel.querySelectorAll('.cash')) {
          const bars = side.querySelectorAll('.cash-bar i'),
            items = side.querySelectorAll('.cash-list > div');
          const step = Math.min(80, 295 / Math.max(bars.length - 1, 1));
          bars.forEach((bar, i) => {
            play(bar, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], 150, 35 + i * step, 'cubic-bezier(.14,.84,.27,1)');
            fade(items[i], 124 + i * step * 0.74, 155, 3);
          });
        }
      },
      { threshold: [0, 0.19, 0.22] },
    );
    view.observe(panel);
    return () => {
      view.disconnect();
      running.forEach((a) => a.cancel());
    };
  }, []);
  return host;
}
