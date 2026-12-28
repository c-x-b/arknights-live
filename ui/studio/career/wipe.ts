import { calm } from './motion';

/** 进出棋盘回放的时长和缓动，侧栏、顶栏和页签跟着用同一套。 */
export const TURN = 440;
export const TURN_EASE = 'cubic-bezier(.3,.5,.15,1)';

/**
 * 斜切转场：一道斜线扫过去，新画面跟着露出来。去棋盘时从左往右，回复盘时从右往左。
 * 直接裁切要显示的那一层，不经过会继承的变量，里面的几百个元素不用跟着重算样式。
 */
export function wipe(stage: HTMLElement, view: HTMLElement, toBoard: boolean): () => void {
  const W = stage.clientWidth,
    H = stage.clientHeight;
  if (!W || !H || calm() || document.hidden) return () => {};
  // 斜线和水平线的夹角固定，上下两端相差高度的三分之一。
  const s = H / 6,
    far = `calc(100% + ${2 * s}px)`,
    near = `${-2 * s}px`;
  const cuts = toBoard
    ? [`polygon(0 0, 0 0, ${near} 100%, 0 100%)`, `polygon(0 0, ${far} 0, 100% 100%, 0 100%)`]
    : [`polygon(${far} 0, 100% 0, 100% 100%, 100% 100%)`, `polygon(0 0, 100% 0, 100% 100%, ${near} 100%)`];
  const line = document.createElement('i');
  line.className = 'wipe';
  line.setAttribute('aria-hidden', 'true');
  stage.append(line);
  const place = (x: number) => `translateX(${x}px) skewX(-18.43494882deg)`;
  const timing: KeyframeAnimationOptions = { duration: TURN, easing: TURN_EASE, fill: 'both' };
  const ends = toBoard ? [-s, W + s] : [W + s, -s];
  const running = [
    view.animate({ clipPath: cuts }, timing),
    line.animate({ transform: ends.map(place) }, timing),
    line.animate({ opacity: [1, 0.9, 0], offset: [0, 0.8, 1] }, { ...timing, easing: 'linear' }),
  ];
  const stop = () => {
    running.forEach((a) => a.cancel());
    line.remove();
  };
  running[0].onfinish = stop;
  return stop;
}
