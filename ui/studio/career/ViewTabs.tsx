import { useLayoutEffect, useRef } from 'preact/hooks';
import { calm } from './motion';
import { clamp, mix } from './palette';

const part = (t: number, from: number, to: number) => clamp((t - from) / (to - from), 0, 1);
const quint = (t: number) => 1 - (1 - t) ** 5;
const cubic = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/** 复盘分析 / 棋盘回放。选中的底板在两个页签之间走，深色字只在底板盖住的地方出现。 */
export function ViewTabs({ board, onReview, onBoard }: { board: boolean; onReview: () => void; onBoard: () => void }) {
  const nav = useRef<HTMLElement>(null),
    over = useRef<HTMLDivElement>(null),
    plate = useRef<ReturnType<typeof createPlate>>(undefined);
  useLayoutEffect(() => {
    const made = (plate.current = createPlate(nav.current!, over.current!));
    return () => made.stop();
  }, []);
  useLayoutEffect(() => plate.current!.go(Number(board)), [board]);
  return (
    <nav ref={nav} class={'view-tabs' + (board ? ' at-board' : '')}>
      <button type="button" aria-pressed={!board} onClick={onReview}>
        复盘分析
      </button>
      <button type="button" data-replay aria-pressed={board} onClick={onBoard}>
        棋盘回放
      </button>
      <div ref={over} class="vt-over" aria-hidden="true">
        <span>复盘分析</span>
        <span>棋盘回放</span>
      </div>
    </nav>
  );
}

/** 底板的两条边各走各的：前面的边先到，后面的边再跟上，看起来像拉伸。 */
function createPlate(nav: HTMLElement, over: HTMLElement) {
  const tabs = [...nav.querySelectorAll<HTMLElement>('button')];
  let at = -1,
    now = [0, 0],
    from = [0, 0],
    to = [0, 0],
    forward = true,
    start = 0,
    frame = 0;
  const paint = () => {
    const h = nav.clientHeight,
      s = h / 6;
    const [a, b] = now;
    over.style.clipPath = `path('M${a + s} 0L${b + s} 0L${b - s} ${h}L${a - s} ${h}Z')`;
  };
  const place = (i: number) => {
    const { offsetLeft: x, offsetWidth: w } = tabs[i];
    return [x + 1, x + w - 1];
  };
  const step = (time: number) => {
    start ||= time;
    const t = time - start,
      lead = quint(part(t, 0, 300)),
      tail = cubic(part(t, 50, 400));
    now = [mix(from[0], to[0], forward ? tail : lead), mix(from[1], to[1], forward ? lead : tail)];
    paint();
    frame = tail < 1 ? requestAnimationFrame(step) : 0;
  };
  const jump = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!nav.clientWidth) return;
    [...over.children].forEach((label, i) => {
      (label as HTMLElement).style.cssText = `left:${tabs[i].offsetLeft}px;width:${tabs[i].offsetWidth}px`;
    });
    now = place(at);
    paint();
  };
  let size = '';
  const watch = new ResizeObserver(() => {
    const next = nav.clientWidth + '/' + nav.clientHeight;
    if (next === size) return;
    size = next;
    jump();
  });
  watch.observe(nav);
  return {
    go(i: number) {
      const first = at < 0;
      forward = i > at;
      at = i;
      if (first || calm() || !nav.clientWidth) return jump();
      from = now;
      to = place(i);
      start = 0;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(step);
    },
    stop() {
      cancelAnimationFrame(frame);
      watch.disconnect();
    },
  };
}
