import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { calm } from './motion';

// 换对局、换盟约都不重建页面：先记下旧画面，渲染完再从旧画面过渡到新画面。
// 只动不透明度、位移和缩放，连着切换时从当前看到的样子接着走。

const GLIDE = 'cubic-bezier(.22,.74,.2,1)';
type Undo = () => void;

/** 换对局 / 换盟约的那一次渲染之前拍下旧画面，渲染之后播放过渡。 */
function useMorph<Host extends HTMLElement, Shot>(
  host: RefObject<Host | null>,
  id: string,
  read: (el: Host) => Shot,
  play: (el: Host, old: Shot) => Undo,
) {
  const seen = useRef(id),
    shot = useRef<Shot | null>(null),
    stop = useRef<Undo>(() => {});
  if (seen.current !== id) {
    seen.current = id;
    const el = host.current;
    // 页面没显示或窗口在后台时不用过渡。
    shot.current = el?.checkVisibility({ visibilityProperty: true }) && !calm() && !document.hidden ? read(el) : null;
    stop.current();
    stop.current = () => {};
  }
  useLayoutEffect(() => {
    const old = shot.current;
    shot.current = null;
    if (old && host.current) stop.current = play(host.current, old);
  }, [id]);
  useLayoutEffect(() => () => stop.current(), []);
}

/* ---------- 换对局：头像、资金和文字 ---------- */

/** 按位置给会变的元素编号，新旧画面里同一个编号互相接续 */
function matchParts(view: HTMLElement) {
  const faces = new Map<string, Element>(),
    texts = new Map<string, Element>(),
    bars = new Map<string, Element>(),
    items = new Map<string, Element>();
  view.querySelectorAll('.op').forEach((op, i) => {
    op.querySelectorAll('.op-face, .op-gear > span').forEach((el, k) => faces.set(`op${i}/${k}`, el));
    op.querySelectorAll('.op-name, .op-dps').forEach((el, k) => texts.set(`op${i}/${k}`, el));
  });
  view.querySelectorAll('.bs-f').forEach((el, i) => faces.set('boss' + i, el));
  view.querySelectorAll('.bs-t .fight').forEach((el, i) => texts.set('boss' + i, el));
  view.querySelectorAll('.cash').forEach((side, i) => {
    texts.set('sum' + i, side.querySelector('.sec-head strong')!);
    side.querySelectorAll('.cash-bar i').forEach((el, k) => bars.set(`${i}/${k}`, el));
    side.querySelectorAll('.cash-list > div').forEach((el, k) => items.set(`${i}/${k}`, el));
  });
  view.querySelectorAll<HTMLElement>('.team tbody tr').forEach((row) => [...row.children].forEach((td, i) => texts.set(`seat${row.dataset.seat}/${i}`, td)));
  return { faces, texts, bars, items };
}
const iconIn = (box: Element) => box.querySelector<HTMLElement>(':scope > .gi:not(.was)');
const sourceOf = (icon: Element | null) => icon?.querySelector('img')?.getAttribute('src') ?? icon?.textContent ?? '';
const colorOf = (el: Element) => getComputedStyle(el).backgroundColor;
function spot(el: Element) {
  const r = el.getBoundingClientRect();
  return { x: r.left - el.closest('.cash')!.getBoundingClientRect().left, w: r.width };
}
const each = <T>(from: Map<string, Element>, f: (el: Element) => T) => new Map([...from].map(([key, el]) => [key, f(el)]));

function readMatch(view: HTMLElement) {
  const { faces, texts, bars, items } = matchParts(view);
  return {
    faces: each(faces, (box) => ({ src: sourceOf(iconIn(box)), copy: iconIn(box)?.cloneNode(true) as HTMLElement | undefined })),
    texts: each(texts, (el) => el.textContent),
    bars: each(bars, (el) => ({ ...spot(el), color: colorOf(el) })),
    items: each(items, (el) => ({ x: spot(el).x, text: el.textContent })),
  };
}
function playMatch(view: HTMLElement, old: ReturnType<typeof readMatch>): Undo {
  const { faces, texts, bars, items } = matchParts(view);
  const running: Animation[] = [],
    extra: HTMLElement[] = [];
  const play = (el: Element, keys: Keyframe[], duration: number, delay = 0) => {
    const a = el.animate(keys, { duration, delay, easing: GLIDE, fill: 'backwards' });
    running.push(a);
    return a;
  };
  for (const [key, box] of faces) {
    const was = old.faces.get(key),
      now = iconIn(box);
    if ((was?.src ?? '') === sourceOf(now)) continue;
    if (was?.copy) {
      const { copy } = was;
      copy.classList.add('was');
      copy.setAttribute('aria-hidden', 'true');
      box.append(copy);
      extra.push(copy);
      play(copy, [{ opacity: 1 }, { opacity: 0 }], 190).onfinish = () => copy.remove();
    } else if (now) play(now, [{ opacity: 0 }, { opacity: 1 }], 190);
  }
  for (const [key, el] of texts) if (old.texts.get(key) !== el.textContent) play(el, [{ opacity: 0.2 }, { opacity: 1 }], 165, 40);
  // 资金条按位置接续：第几段还是第几段，宽度和颜色一起变，中间不会露出空档。
  let edge = 0;
  for (const [key, el] of bars) {
    const now = spot(el),
      color = colorOf(el),
      was = old.bars.get(key);
    if (was) edge = was.x + was.w;
    const from = was ?? { x: edge, w: 0, color };
    play(
      el,
      [
        { transformOrigin: '0 0', transform: `translateX(${from.x - now.x}px) scaleX(${from.w / Math.max(1, now.w)})`, backgroundColor: from.color },
        { transformOrigin: '0 0', transform: 'none', backgroundColor: color },
      ],
      320,
    );
  }
  // 说明文字：内容没变就滑到新位置，变了就在新位置淡入。
  for (const [key, el] of items) {
    const was = old.items.get(key);
    if (was?.text !== el.textContent) play(el, [{ opacity: 0.15 }, { opacity: 1 }], 190, 40);
    else if (Math.abs(was!.x - spot(el).x) > 0.5) play(el, [{ transform: `translateX(${was!.x - spot(el).x}px)` }, { transform: 'none' }], 320);
  }
  return () => {
    running.forEach((a) => a.cancel());
    extra.forEach((el) => el.remove());
  };
}
export const useMatchMorph = (host: RefObject<HTMLElement | null>, match: string) => useMorph(host, match, readMatch, playMatch);

/* ---------- 换盟约：走势图和层数来源共用一条时间线 ---------- */

function sourceRows(flow: HTMLElement) {
  const list = flow.querySelector('.origin .src-list'),
    rows = new Map<string, { node: HTMLElement; left: number; top: number; width: number; height: number; alpha: number }>();
  if (!list) return rows;
  const view = list.getBoundingClientRect();
  for (const node of list.querySelectorAll<HTMLElement>(':scope > .src')) {
    const r = node.getBoundingClientRect();
    if (r.bottom <= view.top + 0.5 || r.top >= view.bottom - 0.5) continue;
    rows.set(node.dataset.source!, { node, left: r.left - view.left, top: r.top - view.top, width: r.width, height: r.height, alpha: Number(getComputedStyle(node).opacity) });
  }
  return rows;
}
function readFlow(flow: HTMLElement) {
  const rows = new Map([...sourceRows(flow)].map(([key, row]) => [key, { ...row, copy: row.node.cloneNode(true) as HTMLElement }]));
  const labels = [...flow.querySelectorAll('.tr-num .bond-value')].map((el) => {
    const copy = el.cloneNode(true) as Element;
    copy.classList.remove('bond-value');
    return copy;
  });
  return { rows, labels };
}
function playFlow(flow: HTMLElement, old: ReturnType<typeof readFlow>): Undo {
  const running: Animation[] = [],
    extra: Element[] = [];
  const play = (el: Element, keys: Keyframe[], duration: number, delay = 0, leaving = false) => {
    const a = el.animate(keys, { duration, delay, easing: GLIDE, fill: 'backwards' });
    running.push(a);
    if (!leaving) return;
    extra.push(el);
    a.onfinish = () => el.remove();
  };

  // 曲线自己会从旧位置走到新位置，数字换成新的再淡入。
  const svg = flow.querySelector<SVGSVGElement>('.trend > svg');
  if (svg && old.labels.length) {
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.setAttribute('class', 'tr-num');
    group.setAttribute('aria-hidden', 'true');
    group.append(...old.labels);
    svg.append(group);
    play(group, [{ opacity: 1 }, { opacity: 0 }], 94, 0, true);
  }
  flow.querySelectorAll('.tr-num .bond-value').forEach((el) => play(el, [{ opacity: 0 }, { opacity: 1 }], 144, 218));

  // 离开的来源放在单独一层里淡出，不撑高列表，也不挡住下一块。
  const list = flow.querySelector('.origin .src-list'),
    now = sourceRows(flow);
  const gone = [...old.rows].filter(([key, row]) => !now.has(key) && row.alpha >= 0.03);
  if (list && gone.length) {
    const rect = list.getBoundingClientRect(),
      root = flow.getBoundingClientRect(),
      layer = document.createElement('div');
    layer.className = 'flow-exit';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.cssText = `left:${rect.left - root.left}px;top:${rect.top - root.top}px;width:${rect.width}px;height:${rect.height}px`;
    flow.append(layer);
    for (const [, row] of gone) {
      row.copy.style.cssText = `position:absolute;left:${row.left}px;top:${row.top}px;width:${row.width}px;height:${row.height}px`;
      layer.append(row.copy);
      play(row.copy, [{ opacity: row.alpha, transform: 'none' }, { opacity: 0, transform: 'translateX(-10px)' }], 114, 0, true);
    }
    play(layer, [{ visibility: 'visible' }, { visibility: 'visible' }], 115, 0, true);
  }
  // 两边都有的滑到新名次，新来的从右侧进来。
  [...now].forEach(([key, row], i) => {
    const was = old.rows.get(key);
    const from = was ? `translate(${was.left - row.left}px,${was.top - row.top}px)` : 'translateX(12px)';
    play(row.node, [{ opacity: was ? was.alpha : 0, transform: from }, { opacity: 1, transform: 'none' }], was ? 314 : 218, was ? 30 : 88 + Math.min(4, i) * 14);
    for (const part of was ? ['b', 'em'] : []) {
      const el = row.node.querySelector(part);
      if (el && el.textContent !== was!.copy.querySelector(part)?.textContent) play(el, [{ opacity: 0.22 }, { opacity: 1 }], 165, 65);
    }
  });
  const title = flow.querySelector('.origin-bond');
  if (title) play(title, [{ opacity: 0.4 }, { opacity: 1 }], 186);

  const stopScan = scan(flow, svg);
  return () => {
    stopScan();
    running.forEach((a) => a.cancel());
    extra.forEach((el) => el.remove());
  };
}
/** 曲线到位以后，一道光从左扫到右。 */
function scan(flow: HTMLElement, svg: SVGSVGElement | null): Undo {
  const light = svg?.querySelector('.scan');
  if (!svg || !light) return () => {};
  let frame = 0,
    timer = 0;
  const clear = () => {
    window.clearTimeout(timer);
    cancelAnimationFrame(frame);
    svg.classList.remove('is-scanning');
  };
  const start = () => {
    if (!svg.isConnected || calm() || document.hidden) return;
    // 还在拖滑轨，等松手再扫。
    if (flow.querySelector('.pk[data-drag]')) return void (timer = window.setTimeout(start, 65));
    svg.classList.add('is-scanning');
    const from = performance.now();
    const step = (now: number) => {
      const p = Math.max(0, (now - from) / 465);
      if (p >= 1) return clear();
      light.setAttribute('gradientTransform', `translate(${(-0.14 + 1.28 * p) * svg.clientWidth} 0)`);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  timer = window.setTimeout(start, 345);
  return clear;
}
export const useFlowMorph = (host: RefObject<HTMLElement | null>, id: string) => useMorph(host, id, readFlow, playFlow);
