import { useLayoutEffect, useRef } from 'preact/hooks';
import { createDials, type Dials } from './dials';
import { pace, useEntryPlan } from './entry';
import { blankReason, type Match, type Round } from './model';
import type { Fight } from './review-model';
import { Count, enemyUrl, Glyph, Icon, short } from './Visuals';

const full = (n: number) => Math.round(n).toLocaleString();
const hint = (f: Fight) =>
  [
    f.name,
    f.total != null ? '本方伤害 ' + full(f.total) + (f.team ? ' / 全队 ' + full(f.team) : '') : '',
    f.extra ? '未对应到干员 ' + full(f.extra) : '',
  ]
    .filter(Boolean)
    .join('\n');

/** R14、R15 首领圆盘，点一下切换左边的阵容；左右方向键也能换。 */
export function Bosses({ match, fights, current, pick }: { match: string; fights: Fight[]; current?: Fight; pick: (round: number) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const dials = useRef<Dials>(undefined);
  const plan = useRef(useEntryPlan());
  plan.current = useEntryPlan();
  const at = Math.max(0, fights.indexOf(current!));
  useLayoutEffect(() => {
    const made = (dials.current = createDials(host.current!, () => plan.current));
    return () => made.stop();
  }, []);
  const rings = fights.map((f) => Math.min(1, Math.max(0, f.ring ?? 0)));
  useLayoutEffect(() => dials.current!.sync(match, rings, at), [match, rings.join(), at]);
  const move = (e: KeyboardEvent) => {
    const to = { ArrowLeft: at - 1, ArrowUp: at - 1, ArrowRight: at + 1, ArrowDown: at + 1, Home: 0, End: fights.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = fights[Math.min(fights.length - 1, Math.max(0, to))];
    pick(next.number);
    host.current!.querySelector<HTMLElement>(`[data-boss="${next.number}"]`)?.focus({ preventScroll: true });
  };
  return (
    <div ref={host} class="bosses" role="group" aria-label="选择回合" onKeyDown={move} onPointerLeave={() => dials.current?.hover(-1)}>
      {fights.map((f, i) => (
        <div key={'face' + i} class="bs-f" aria-hidden="true">
          <Icon name={f.name} src={f.enemyId && enemyUrl(f.enemyId)} size={0} />
        </div>
      ))}
      <canvas aria-hidden="true" />
      {fights.map((f, i) => (
        <div key={'text' + i}>
          <Label fight={f} />
          <Label fight={f} small />
        </div>
      ))}
      {fights.map((f, i) => (
        <button
          key={'hit' + i}
          type="button"
          class="bs-hit"
          data-boss={f.number}
          aria-label={`R${f.number} ${f.name}`}
          aria-pressed={i === at}
          tabIndex={i === at ? 0 : -1}
          disabled={fights.length < 2}
          title={hint(f)}
          onClick={() => pick(f.number)}
          onPointerMove={(e) => dials.current?.hover(e.pointerType === 'mouse' ? i : -1)}
        />
      ))}
    </div>
  );
}

function Label({ fight: f, small }: { fight: Fight; small?: boolean }) {
  const [num, unit] = f.total != null ? short(f.total) : ['—', ''];
  return (
    <div class={'bs-t' + (small ? ' min' : '')} aria-hidden="true">
      <div class="fight">
        <span class="fight-no">R{f.number}</span>
        <b class="fight-dmg">
          {num}
          {unit && <small>{unit}</small>}
        </b>
        {f.share != null && (
          <span class="fight-share">
            占全队 <b>{(f.share * 100).toFixed(1)}%</b>
          </span>
        )}
      </div>
    </div>
  );
}

/** 整局漏怪；联机再加兜怪。 */
export function Defense({ match, list, coop }: { match: Match; list: Round[]; coop: boolean }) {
  return (
    <div class="defense">
      <Tally kind="leak" label="漏怪" v={match.leaks} why={blankReason(match, list, 'leaks')} />
      {coop && <Tally kind="cover" label="兜怪" v={match.cover} why={blankReason(match, list, 'cover')} />}
    </div>
  );
}
function Tally({ kind, label, v, why }: { kind: 'leak' | 'cover'; label: string; v?: number; why?: string }) {
  const plan = useEntryPlan();
  return (
    <div class={'tally is-' + kind} title={v == null ? why : undefined}>
      <Glyph kind={kind} />
      <span>{label}</span>
      <b class={v == null ? 'blank' : ''}>{v == null ? '—' : <Count v={v} pace={() => pace(plan, 'tally', 900, 250)} />}</b>
    </div>
  );
}
