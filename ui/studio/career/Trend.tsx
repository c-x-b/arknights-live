import type { RefObject } from 'preact';
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BondRail } from './BondRail';
import { pace, useEntryPlan } from './entry';
import { layerValue, sum, type Round } from './model';
import { calm, useSize, useTween } from './motion';
import { hasSettle, quietRound, type Layered } from './review-model';
import { enemyUrl, Glyph } from './Visuals';

interface PanelProps {
  list: Round[];
  coop: boolean;
  bonds: Layered[];
  bond?: Layered;
  pick: (id: string) => void;
  replay?: (ms: number) => void;
}
/** 逐回合走势：标题、盟约切换和图。 */
export function TrendPanel({ list, coop, bonds, bond, pick, replay }: PanelProps) {
  return (
    <div class="flow-trend">
      <div class="sec-head">
        <h2 data-no="02">逐回合走势</h2>
        {bonds.length > 0 && <BondRail list={bonds} value={bond?.id} pick={pick} />}
      </div>
      <Trend list={list} coop={coop} bond={bond} settle={hasSettle(list, bonds)} replay={replay} />
    </div>
  );
}

/**
 * 悬停的回合和它的浮层。首次出现和离开时淡入淡出；在回合之间移动时，近的滑过去，
 * 要换到另一侧时直接换，免得从鼠标下面横穿。
 */
function useRoundCard(host: RefObject<HTMLDivElement | null>) {
  const [active, setActive] = useState(-1);
  const leaving = useRef(0),
    before = useRef<number | null>(null);
  const select = (index: number) => {
    const el = host.current;
    window.clearTimeout(leaving.current);
    if (index < 0 && active >= 0 && el && !calm()) {
      el.classList.add('tip-leaving');
      leaving.current = window.setTimeout(() => {
        before.current = null;
        setActive(-1);
      }, 102);
      return;
    }
    el?.classList.remove('tip-leaving');
    setActive(index);
  };
  useLayoutEffect(() => () => window.clearTimeout(leaving.current), []);
  // 内容多的回合往上让，整张浮层留在看得见的范围里。
  useLayoutEffect(() => {
    const chart = host.current,
      tip = chart?.querySelector<HTMLElement>('.tr-tip');
    if (!chart || !tip) return;
    const view = chart.closest('.main-panel')!;
    const fit = () => {
      const top = chart.getBoundingClientRect().top,
        port = view.getBoundingClientRect();
      const y = Math.max(Math.max(6, port.top), Math.min(top + 4, Math.min(innerHeight, port.bottom) - 8 - tip.offsetHeight));
      tip.style.top = y - top + 'px';
    };
    const size = new ResizeObserver(fit);
    size.observe(tip);
    size.observe(chart);
    fit();
    view.addEventListener('scroll', fit, { passive: true });
    window.addEventListener('resize', fit);
    return () => {
      size.disconnect();
      view.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
    };
  }, [active >= 0]);
  useLayoutEffect(() => {
    const tip = host.current?.querySelector<HTMLElement>('.tr-tip');
    if (!tip) return void (before.current = null);
    const x = Number(tip.dataset.x),
      old = before.current,
      moving = tip.getAnimations().find((a) => a.id === 'shift');
    const from = moving ? new DOMMatrixReadOnly(getComputedStyle(tip).transform).m41 : old;
    before.current = x;
    if (calm() || old === null || old === x) return;
    for (const a of tip.getAnimations()) if (a.id === 'shift' || a.id === 'swap') a.cancel();
    if (Math.abs(x - old) > tip.offsetWidth * 0.76) tip.animate([{ opacity: 0.45 }, { opacity: 1 }], { id: 'swap', duration: 108 });
    else tip.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${x}px)` }], { id: 'shift', duration: 132, easing: 'cubic-bezier(.2,.8,.22,1)' });
  }, [active]);
  return [active, select] as const;
}

/** 柱子和圆圈的图例，放在图的左上角。 */
function Legend({ list, coop }: { list: Round[]; coop: boolean }) {
  return (
    <div class="legend">
      {list.some((r) => r.leaks != null) && (
        <span>
          <Glyph kind="leak" />
          漏怪
        </span>
      )}
      {coop && list.some((r) => r.cover != null) && (
        <span>
          <Glyph kind="cover" />
          兜怪
        </span>
      )}
      {list.some((r) => quietRound(r, coop)) && (
        <span>
          <i class="o" />
          零漏
        </span>
      )}
    </div>
  );
}

type Point = [x: number, y: number];
/** 单调三次插值：曲线平滑，但不会冲过数据点。 */
function curve(p: Point[]) {
  const n = p.length;
  if (n < 2) return n ? `M${p[0]}` : '';
  const d = p.slice(1).map((q, i) => (q[1] - p[i][1]) / (q[0] - p[i][0]));
  const m = p.map((_, i) => {
    if (!i) return d[0];
    if (i === n - 1) return d[n - 2];
    return d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
  });
  let path = `M${p[0]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = (p[i + 1][0] - p[i][0]) / 3;
    path += `C${p[i][0] + h} ${p[i][1] + m[i] * h} ${p[i + 1][0] - h} ${p[i + 1][1] - m[i + 1] * h} ${p[i + 1]}`;
  }
  return path;
}

interface Props {
  list: Round[];
  coop: boolean;
  bond?: Layered;
  /** 末尾是否有「结算」一格 */
  settle: boolean;
  /** 点回合跳到棋盘回放；没有录像文件时不能点。 */
  replay?: (ms: number) => void;
}
function Trend({ list, coop, bond, settle, replay }: Props) {
  const [host, W, H] = useSize<HTMLDivElement>();
  const [hover, setHover] = useRoundCard(host);
  const plan = useEntryPlan();
  const id = useId();
  const end = bond?.end ?? null;
  const n = list.length + (settle ? 1 : 0);
  const layers = useMemo(
    () => [...list.map((r) => (bond ? layerValue(r, bond.name, false) : null)), ...(settle ? [end] : [])],
    [list, bond?.name, end, settle],
  );
  const most = Math.max(1, ...layers.map((v) => v ?? 0));
  const level = useTween(layers.map((v) => (v ?? 0) / most), [360, 0], true);
  const [drawn] = useTween([1], () => pace(plan, 'line', 1300, 200));

  const base = H - 28,
    top = 36,
    tall = base - top,
    cw = W / n;
  const x = (i: number) => (i + 0.5) * cw;
  const leak = (r: Round) => (r.source?.isBoss ? 0 : (r.leaks ?? 0));
  const cover = (r: Round) => (r.source?.isBoss || !coop ? 0 : (r.cover ?? 0));
  const worst = Math.max(1, ...list.map((r) => leak(r) + cover(r)));
  const heap = useTween(list.flatMap((r) => [leak(r) / worst, cover(r) / worst]), [360, 0], true);
  const bar = (v: number, i: number) => {
    const grow = Math.min(1, Math.max(0, (drawn * 1.3 - i / n) * 3.4));
    return tall * 0.46 * v * grow;
  };
  const wide = Math.min(20, cw * 0.4);

  // 没有盟约数据的回合断开，不连线。
  const runs: Array<Array<{ i: number; at: Point }>> = [];
  let open: (typeof runs)[number] | null = null;
  layers.forEach((v, i) => {
    if (v == null) return void (open = null);
    if (!open) runs.push((open = []));
    open.push({ i, at: [x(i), base - tall * level[i]] });
  });
  const dots = runs.flat();
  // 后面陡升时，数字往左让开曲线。
  const lean = (i: number) => (i + 1 < n && layers[i + 1] != null && (level[i + 1] - level[i]) * tall > 24 ? 9 : 0);
  // 左上角是图例；前几回合的点升到图例旁边时，数字写到点的下面。
  const labelY = new Map(
    dots.filter((d) => layers[d.i]).map((d) => [d.i, d.at[1] + (d.at[0] < 205 && base - (tall * layers[d.i]!) / most < 52 ? 20 : -12)]),
  );
  // 柱子的数字和曲线的数字挤在一起时，柱子的数字让到上方。
  const barY = list.map((r, i) => {
    if (!leak(r) && !cover(r)) return null;
    const y = base - bar(heap[2 * i] + heap[2 * i + 1], i) - 8,
      other = labelY.get(i);
    return other != null && y > other - 16 && y < other + 26 ? other - 16 : y;
  });
  const shown = (i: number) => Math.min(1, Math.max(0, (drawn * n * 1.1 - i) * 1.2));
  const r = list[hover];
  const beam = Math.max(45, W * 0.105);

  return (
    <div ref={host} class="trend" onMouseLeave={() => setHover(-1)}>
      {W > 0 && (
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="逐回合走势">
          <defs>
            <linearGradient id={id + 'fill'} x1="0" y1="0" x2="0" y2="1">
              <stop class="s-area" offset="0" stop-opacity=".26" />
              <stop class="s-area" offset="1" stop-opacity="0" />
            </linearGradient>
            <linearGradient id={id + 'scan'} class="scan" gradientUnits="userSpaceOnUse" x1={-beam} x2={beam} y1="0" y2="0">
              <stop offset="0" stop-opacity="0" />
              <stop offset=".31" stop-opacity=".3" />
              <stop class="core" offset=".52" stop-opacity="1" />
              <stop offset=".68" stop-opacity=".48" />
              <stop offset="1" stop-opacity="0" />
            </linearGradient>
            <linearGradient id={id + 'boss'} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stop-color="#fff" stop-opacity="0" />
              <stop offset="1" stop-color="#fff" stop-opacity=".07" />
            </linearGradient>
            <clipPath id={id + 'reveal'}>
              <rect x="0" y="0" width={W * drawn} height={H} />
            </clipPath>
          </defs>
          {list.map((row, i) => row.source?.isBoss && <rect class="tr-boss" x={i * cw} y={top - 22} width={cw} height={base - top + 22} fill={`url(#${id}boss)`} />)}
          {hover >= 0 && <rect class="tr-band" x={hover * cw} y={top - 22} width={cw} height={base - top + 22} />}
          <line class="tr-base" x1="0" x2={W} y1={base} y2={base} />
          {list.map((row, i) => {
            const a = bar(heap[2 * i], i),
              b = bar(heap[2 * i + 1], i);
            return (
              <g>
                {a > 0 && <rect class="tr-leak" x={x(i) - wide / 2} y={base - a} width={wide} height={a} />}
                {b > 0 && <rect class="tr-cover" x={x(i) - wide / 2} y={base - a - b - (a ? 2 : 0)} width={wide} height={b} />}
                {quietRound(row, coop) && <circle class="tr-quiet" cx={x(i)} cy={base} r="4.5" />}
              </g>
            );
          })}
          <g clip-path={`url(#${id}reveal)`}>
            {runs.map((run) => {
              const line = curve(run.map((d) => d.at)),
                under = `${line}L${run[run.length - 1].at[0]} ${base}L${run[0].at[0]} ${base}Z`,
                brush = `url(#${id}scan)`;
              return (
                <>
                  {run.length > 1 && <path d={under} fill={`url(#${id}fill)`} stroke="none" />}
                  <path class="tr-line-edge" d={line} />
                  <path class="tr-line" d={line} />
                  {run.length > 1 && (
                    <g class="scan-pass">
                      <path d={under} fill={brush} stroke="none" opacity=".11" />
                      <path d={line} fill="none" stroke={brush} stroke-width="9" opacity=".17" />
                      <path d={line} fill="none" stroke={brush} stroke-width="3" opacity=".92" />
                    </g>
                  )}
                </>
              );
            })}
          </g>
          {list.map((row, i) => {
            const icon = row.source?.isBoss && row.source.summary.bossEnemyId;
            if (!icon) return null;
            const s = Math.min(15, cw * 0.36),
              cy = base - s - 7;
            return (
              <g opacity={shown(i)}>
                <clipPath id={id + 'b' + i}>
                  <circle cx={x(i)} cy={cy} r={s} />
                </clipPath>
                <image
                  href={enemyUrl(icon)}
                  x={x(i) - (s * 128) / 112}
                  y={cy - (s * 128) / 112}
                  width={(s * 256) / 112}
                  clip-path={`url(#${id}b${i})`}
                />
                <circle class="tr-face" cx={x(i)} cy={cy} r={s} />
              </g>
            );
          })}
          {dots.map((d) => (
            <circle class={'tr-dot' + (d.i === hover ? ' on' : '')} cx={d.at[0]} cy={d.at[1]} r={d.i === hover ? 5.5 : layers[d.i] ? 3.5 : 2.5} opacity={shown(d.i)} />
          ))}
          {hover >= 0 && layers[hover] != null && <circle key={hover} class="tr-ring" cx={x(hover)} cy={base - tall * level[hover]} r="9.5" />}
          <g class="tr-num">
            {dots.map(
              (d) =>
                !!layers[d.i] && (
                  <text x={d.at[0] - lean(d.i)} y={labelY.get(d.i)} opacity={shown(d.i)} class={'bond-value' + (d.i === n - 1 || d.i === hover ? ' on' : '')}>
                    {layers[d.i]}
                  </text>
                ),
            )}
            {list.map(
              (row, i) =>
                barY[i] != null && (
                  <text x={x(i)} y={barY[i]!} opacity={shown(i)}>
                    {leak(row) > 0 && <tspan class="is-leak">{leak(row)}</tspan>}
                    {leak(row) > 0 && cover(row) > 0 && ' '}
                    {cover(row) > 0 && <tspan class="is-cover">{cover(row)}</tspan>}
                  </text>
                ),
            )}
          </g>
          <g class="tr-axis">
            {Array.from({ length: n }, (_, i) => (
              <text x={x(i)} y={H - 8} class={i === hover ? 'on' : ''}>
                {list[i] ? (cw < 30 ? list[i].number : 'R' + list[i].number) : '结算'}
              </text>
            ))}
          </g>
        </svg>
      )}
      <Legend list={list} coop={coop} />
      <div class="tr-hits">
        {list.map((row, i) => (
          <button
            type="button"
            data-round={row.number}
            aria-label={'第 ' + row.number + ' 回合'}
            aria-disabled={!replay || row.ms == null}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(-1)}
            onClick={() => row.ms != null && replay?.(row.ms)}
          />
        ))}
        {settle && <span onMouseEnter={() => setHover(-1)} />}
      </div>
      {r && <Tip r={r} coop={coop} bond={bond} layer={layers[hover]} before={layers[hover - 1]} x={x(hover)} cw={cw} W={W} play={!!replay && r.ms != null} />}
    </div>
  );
}

const TIP = 232;
interface TipProps {
  r: Round;
  coop: boolean;
  bond?: Layered;
  layer: number | null;
  before?: number | null;
  x: number;
  cw: number;
  W: number;
  play: boolean;
}
function Tip({ r, coop, bond, layer, before, x, cw, W, play }: TipProps) {
  const s = r.source?.summary,
    c = r.source?.changes,
    boss = r.source?.isBoss;
  const rows: Array<[string, preact.ComponentChildren]> = [];
  const add = (label: string, value: preact.ComponentChildren) => value != null && value !== '' && rows.push([label, value]);
  if (bond && layer != null) add(bond.name, <>{layer}{before != null && layer > before && <em>+{layer - before}</em>}</>);
  if (!boss) {
    add('漏怪', r.leaks != null ? <span class={r.leaks ? 'is-leak' : ''}>{r.leaks}</span> : null);
    if (coop) add('兜怪', r.cover != null ? <span class={r.cover ? 'is-cover' : ''}>{r.cover}</span> : null);
  }
  add('生命', r.hp != null ? <>{r.hp}{!!r.hpLoss && <em class="is-leak">−{r.hpLoss}</em>}</> : null);
  add('商店', r.tier != null ? <>{r.tier} 本{c?.termUp && <em>升本</em>}</> : null);
  add('花费', r.expenses ? sum(r.expenses) + ' G' : null);
  if (r.source && r.expenses) add('刷新', r.source.shop.refreshes + ' 次');
  const words: Array<[string, string]> = [];
  if (c?.newElites.length) words.push(['新精锐', c.newElites.join('、')]);
  for (const d of c?.decisions ?? []) words.push([d.kind, d.pick]);
  const right = x + cw / 2 + 10,
    left = right + TIP > W ? Math.max(0, x - cw / 2 - 10 - TIP) : right;
  return (
    <div class="tr-tip" data-x={left} style={{ width: TIP + 'px', transform: `translateX(${left}px)` }}>
      <div class="tip-head">
        <b>R{r.number}</b>
        <span>{(boss ? s?.bossName : s?.enemyTypeName) ?? ''}</span>
      </div>
      <dl>
        {rows.map(([k, v]) => (
          <div>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {words.map(([k, v]) => (
        <p>
          <span>{k}</span>
          {v}
        </p>
      ))}
      {play && (
        <div class="tip-go">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M5 3.5 12 8l-7 4.5z" />
          </svg>
          点击查看这一回合的棋盘
        </div>
      )}
    </div>
  );
}
