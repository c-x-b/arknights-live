import { useEffect, useRef, useState } from 'preact/hooks';
import type { EChartsCoreOption } from 'echarts/core';
import type { Bond } from './model';
import { useTween, type Pace } from './motion';
import bands from './bands.json';

const base = window.api?.assetsBase;
export const bondUrl = (id: string) => base + '/covenant-icons/' + encodeURIComponent(id) + '.png';
export const avatarUrl = (av: string) => base + '/operator-avatars/' + encodeURIComponent(av) + '.png';
export const equipUrl = (name: string) => base + '/equipment-icons/' + encodeURIComponent(name.replace(/^精锐/, '')) + '.png';
export const enemyUrl = (id: string) => base + '/enemy-icons/' + encodeURIComponent(id) + '.png';
export function Icon({ name, src, size, cls = '' }: { name: string; src?: string; size: number; cls?: string }) {
  const [bad, setBad] = useState('');
  return (
    <span class={'gi' + (cls ? ' ' + cls : '')} style={{ '--gi-size': size + 'px' }} title={name}>
      {src && src !== bad ? (
        <img class="gi-img" src={src} alt={name} onError={() => setBad(src)} />
      ) : (
        <span class="gi-fallback">{name.slice(0, 1)}</span>
      )}
    </span>
  );
}
/** 去掉策略名两头的引号，如 “追随者们”。 */
export const plainName = (name: string) => name.replace(/^[“"]+|[”"]+$/g, '');
export function strategyUrl(name: string) {
  const map = bands as Record<string, string>;
  const bare = plainName(name);
  const id = map[name] ?? map[bare] ?? map[`“${bare}”`] ?? (/^band_[a-z0-9_]+$/i.test(name) ? name : undefined);
  return id ? base + '/strategy-icons/' + encodeURIComponent(id) + '.webp' : undefined;
}
export function Strategy({ name, size = 36 }: { name: string; size?: number }) {
  const src = strategyUrl(name);
  const fallback = name.replace(/^[“"「『《]+/, '').slice(0, 1) || name.slice(0, 1);
  const [bad, setBad] = useState('');
  return (
    <span class="gi gi-strategy" style={{ '--gi-size': size + 'px' }} title={name}>
      <span class="gi-strategy-main">
        {src && src !== bad ? (
          <img class="gi-img" src={src} alt={name} onError={() => setBad(src)} />
        ) : (
          <span class="gi-fallback">{fallback}</span>
        )}
      </span>
    </span>
  );
}
export function BondIcon({ bond, size = 22, stack = true, active = true }: { bond: Bond; size?: number; stack?: boolean; active?: boolean }) {
  const [bad, setBad] = useState('');
  const src = bondUrl(bond.id);
  const shown = stack && bond.stack != null && bond.stack > 0;
  return (
    <span
      class={'gi gi-bond' + (active ? '' : ' is-inactive') + (shown ? ' has-stack' : '')}
      style={{ '--gi-size': size + 'px' }}
      title={bond.name}
    >
      <span class="gi-bond-media">
        {src !== bad ? (
          <img class="gi-img" src={src} alt={bond.name} onError={() => setBad(src)} />
        ) : (
          <span class="gi-fallback">{bond.name.slice(0, 1)}</span>
        )}
      </span>
      {shown && <span class="gi-stack num">{bond.stack}</span>}
    </span>
  );
}
// 自绘的实心图标：漏怪是跑动的小人，姿势参照游戏里的漏怪标记；兜怪是盾牌。
const glyph = {
  leak: (
    <>
      <circle cx="10.1" cy="3.9" r="2.7" />
      <path d="M9.4 8.48A1.5 1.5 0 0 1 10.16 8.07L15.95 6.88A1.7 1.7 0 0 1 17.94 8.14L18.83 11.79A0.35 0.35 0 0 1 18.58 12.21L17.02 12.59A0.35 0.35 0 0 1 16.6 12.33L15.95 9.67A0.45 0.45 0 0 0 15.42 9.34L14.94 9.44A0.85 0.85 0 0 0 14.28 10.45L15.42 15.7A0.7 0.7 0 0 0 16.61 16.03L18.92 13.57A0.35 0.35 0 0 1 19.42 13.55L20.58 14.65A0.35 0.35 0 0 1 20.6 15.14L16.52 19.49A1.35 1.35 0 0 1 14.37 19.23L13.39 17.52A1.1 1.1 0 0 0 11.92 17.09L9.89 18.18A0.5 0.5 0 0 0 9.7 18.89L11.49 21.8A0.35 0.35 0 0 1 11.38 22.28L10.02 23.12A0.35 0.35 0 0 1 9.54 23.01L7.02 18.92A1.5 1.5 0 0 1 7.58 16.81L8.8 16.16A1.6 1.6 0 0 0 9.62 14.53L9.4 12.86A0.5 0.5 0 0 0 8.55 12.58L8.27 12.85A1.7 1.7 0 0 1 7.07 13.35L3.05 13.35A0.35 0.35 0 0 1 2.7 13L2.7 11.4A0.35 0.35 0 0 1 3.05 11.05L6.49 11.05A0.8 0.8 0 0 0 7.06 10.82z" />
    </>
  ),
  cover: <path fill-rule="evenodd" d="M12 2 3.8 5.2v6.3c0 5.1 3.4 8.8 8.2 10.5 4.8-1.7 8.2-5.4 8.2-10.5V5.2zM7.3 11.9l1.6-1.6 2.3 2.3 4.3-4.7 1.7 1.5-5.9 6.5z" />,
};
export function Glyph({ kind }: { kind: 'leak' | 'cover' }) {
  return (
    <svg class={'glyph is-' + kind} viewBox="0 0 24 24" aria-hidden="true">
      {glyph[kind]}
    </svg>
  );
}
/** 万 / 亿 的缩写。单位按 scale 定，数字滚动时单位不会跳。 */
export function short(v: number, scale = v): [string, string] {
  if (scale >= 1e8) return [(v / 1e8).toFixed(2), '亿'];
  if (scale >= 1e4) return [(v / 1e4).toFixed(scale >= 1e6 ? 0 : 1), '万'];
  return [Math.round(v).toLocaleString(), ''];
}
export const percent = (v: number) => (v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0) + '%';
/** 滚动到目标值的数字。 */
export function Count({ v, pace }: { v: number; pace?: Pace | (() => Pace) }) {
  const [now] = useTween([v], pace);
  const [num, unit] = short(now, v);
  return (
    <>
      {num}
      {unit && <small>{unit}</small>}
    </>
  );
}

type PlotProps = {
  className?: string;
  option: EChartsCoreOption;
  pick?: (index: number) => void;
  count?: number;
  setup?: (chart: ReturnType<typeof import('./charts').init>) => void;
};
export function Plot({ className = 'chart-box', option, pick, count = 0, setup }: PlotProps) {
  const host = useRef<HTMLDivElement>(null);
  const handler = useRef(pick);
  handler.current = pick;
  useEffect(() => {
    let closed = false;
    const node = host.current!;
    let chart: ReturnType<typeof import('./charts').init> | undefined;
    const observer = new ResizeObserver(async () => {
      if (!node.clientWidth || !node.clientHeight) return;
      if (chart) {
        chart.resize();
        return;
      }
      const { init } = await import('./charts');
      if (closed || chart || !node.clientWidth || !node.clientHeight) return;
      chart = init(node);
      chart.setOption({
        animation: false,
        textStyle: { fontFamily: 'Bahnschrift, Microsoft YaHei UI' },
        ...option,
      });
      setup?.(chart);
      if (count)
        chart.getZr().on('click', (event) => {
          const xy = [event.offsetX, event.offsetY];
          if (!chart?.containPixel('grid', xy)) return;
          const index = chart.convertFromPixel({ xAxisIndex: 0 }, xy[0]) as number;
          if (index >= 0 && index < count) handler.current?.(index);
        });
    });
    observer.observe(node);
    return () => {
      closed = true;
      observer.disconnect();
      chart?.dispose();
    };
  }, [option, count]);
  return <div ref={host} class={className} />;
}

export const tooltip = {
  trigger: 'axis',
  renderMode: 'richText',
  backgroundColor: '#191c20',
  borderColor: '#393c41',
  textStyle: { color: '#eceef0' },
  confine: true,
};
export const axis = {
  type: 'value',
  min: 0,
  minInterval: 1,
  axisLabel: { color: '#8d949e' },
  splitLine: { lineStyle: { color: '#ffffff11', type: 'dashed' } },
};
export const growth = {
  type: 'line',
  smooth: 0.32,
  smoothMonotone: 'x',
  symbol: 'circle',
  symbolSize: 6,
  color: '#ffcc00',
  lineStyle: { width: 2.3 },
  itemStyle: { borderWidth: 1.5, borderColor: '#131518' },
  label: { show: true, position: 'top', distance: 4, color: '#eceef0', fontWeight: 600, fontSize: 11 },
  areaStyle: {
    color: {
      type: 'linear',
      x: 0,
      y: 0,
      x2: 0,
      y2: 1,
      colorStops: [
        { offset: 0, color: 'rgba(255,204,0,.22)' },
        { offset: 1, color: 'rgba(255,204,0,0)' },
      ],
    },
  },
};
