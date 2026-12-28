export interface Loop {
  /** 有东西要动时叫醒；已经在跑就不用管 */
  wake(): void;
  stop(): void;
}
/** 平静时两次重画的间隔，按 30 帧算；留 4 毫秒容忍计时误差 */
const REST = 1000 / 30 - 4;
/** 高刷新率的屏幕上隔帧画，每秒不超过 110 帧 */
const DENSE = 9;
/** 上一次重画和上一次平静重画的时刻。几块画布共用，凑在同一帧里画。 */
let drawn = 0,
  rested = 0;

/** 这么久没人碰页面，起伏就慢慢停住 */
const LINGER = 30_000;
let touched = performance.now();
const dozing = new Set<() => void>();
const noticed = () => {
  touched = performance.now();
  for (const rouse of dozing) rouse();
  dozing.clear();
};
for (const name of ['pointermove', 'pointerdown', 'wheel', 'keydown', 'focus']) window.addEventListener(name, noticed, { capture: true, passive: true });
// 切到别的窗口（多半是游戏）时不等，直接开始停。
window.addEventListener('blur', (e) => {
  if (e.target === window) touched = -LINGER;
});

/**
 * 画布的动画循环。step 返回 false 就停下，等下一次 wake。
 * 返回 'rest' 表示只剩缓慢的起伏，隔帧再画：任何一处变化都要重新合成整个窗口，比画图本身贵得多，
 * 而这时每次只动零点几像素。wake 之后马上恢复满帧。
 * flow 是起伏的快慢，平时是 1；没人用时降到 0，循环跟着停，有动静再接着走。
 * 滚出屏幕、切到棋盘或窗口在后台时自动停，回来再接着走。
 */
export function loop(host: Element, step: (dt: number, now: number, flow: number) => boolean | 'rest'): Loop {
  let frame = 0,
    timer = 0,
    last = 0,
    flow = 1,
    seen = false,
    owed = false,
    resting = false;
  const tick = (now: number) => {
    frame = 0;
    if (now !== drawn && now - drawn < DENSE) return retry();
    if (resting) {
      if (now !== rested && now - rested < REST) return retry();
      rested = now;
    }
    drawn = now;
    const dt = Math.min(resting ? 0.04 : 0.034, Math.max(0, (now - last) / 1000)) || 0.016;
    last = now;
    flow = now - touched < LINGER ? Math.min(1, flow + dt / 0.6) : Math.max(0, flow - dt / 1.6);
    const state = step(dt, now, flow);
    resting = state === 'rest';
    if (resting && !flow) dozing.add(next);
    else if (state) next();
  };
  // 还没到点就下一帧再看。这里不能再睡，否则会一直和别的画布错开，永远轮不到。
  const retry = () => void (frame = requestAnimationFrame(tick));
  const next = () => {
    if (frame || timer) return;
    owed = !seen || document.hidden;
    if (owed) return;
    if (!resting) retry();
    // 平静时先睡一会儿再要下一帧，中间不用空转。
    else
      timer = window.setTimeout(() => {
        timer = 0;
        retry();
      }, REST - 9);
  };
  const halt = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = timer = 0;
  };
  const wake = () => {
    if (timer) halt();
    resting = false;
    next();
  };
  const resume = () => {
    if (!owed) return;
    last = performance.now();
    wake();
  };
  const view = new IntersectionObserver((entries) => {
    seen = entries[entries.length - 1].isIntersecting;
    if (seen) resume();
    else if (frame || timer) {
      halt();
      owed = true;
    }
  });
  view.observe(host);
  document.addEventListener('visibilitychange', resume);
  return {
    wake,
    stop() {
      halt();
      dozing.delete(next);
      view.disconnect();
      document.removeEventListener('visibilitychange', resume);
    },
  };
}
