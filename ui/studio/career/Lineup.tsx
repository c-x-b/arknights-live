import { useLayoutEffect, useRef } from 'preact/hooks';
import { Bosses, Defense } from './Bosses';
import { pace, useEntryPlan } from './entry';
import type { Match, Round, Unit } from './model';
import { useFor, useShuffle, useSlots } from './motion';
import type { Fight } from './review-model';
import { avatarUrl, Count, equipUrl, Icon } from './Visuals';
import { createWater, type Water } from './water';

/** 同名干员按出现顺序编号，换阵容时才能对上是哪一个。 */
function keysOf(units: Unit[]) {
  const seen = new Map<string, number>();
  return units.map((u) => {
    const n = (seen.get(u.name) ?? 0) + 1;
    seen.set(u.name, n);
    return u.name + n;
  });
}

/** 首屏上半部分：左边是所选回合的阵容，右边是首领、漏怪和兜怪。 */
export function Lineup({ match, fights, list, coop }: { match: Match; fights: Fight[]; list: Round[]; coop: boolean }) {
  const [selected, setSelected] = useFor<number | undefined>(match.id, undefined);
  const fight = fights.find((f) => f.number === selected) ?? fights.at(-1);
  // 没打到首领时显示最后一回合的阵容。
  const units = fight?.units ?? list.at(-1)?.board ?? match.units;
  const measured = units.some((u) => u.damage != null);
  const most = Math.max(1, ...units.map((u) => u.damage ?? 0));
  const slots = useSlots(keysOf(units), match.id);
  const row = useShuffle<HTMLDivElement>(slots);
  const known = match.leaks != null || (coop && match.cover != null) || !!match.file || !!match.demo;
  // 列数按人数最多的首领回合定，换回合时卡片大小不变。
  const columns = Math.max(8, units.length, ...fights.map((f) => f.units.length));

  const water = useRef<Water>(undefined);
  const plan = useRef(useEntryPlan());
  plan.current = useEntryPlan();
  useLayoutEffect(() => {
    const made = (water.current = createWater(row.current!, () => plan.current));
    return () => made.stop();
  }, []);
  const poured = useRef({ match: match.id, round: fight?.number });
  useLayoutEffect(() => {
    const was = poured.current;
    poured.current = { match: match.id, round: fight?.number };
    water.current!.sync();
    if (was.match === match.id && was.round !== fight?.number) water.current!.refill();
  }, [units, match.id, fight?.number]);

  return (
    <section class={'stage' + (fights.length || known ? '' : ' is-plain')}>
      <div class="stage-in">
        <div class="squad">
          <div class="sec-head">
            <h2 data-no="01">{fight && fight !== fights.at(-1) ? 'R' + fight.number + ' 阵容' : '最终阵容'}</h2>
            {fight?.partial && <span class="short-of">伤害记录不完整</span>}
          </div>
          <div ref={row} class="ops" style={{ '--n': columns }}>
            {units.map((u, i) => (
              <Operator key={slots[i]} id={slots[i]} unit={u} fill={(u.damage ?? 0) / most} measured={measured} />
            ))}
          </div>
        </div>
        {(fights.length > 0 || known) && (
          <div class="result">
            {fights.length > 0 && <Bosses match={match.id} fights={fights} current={fight} pick={setSelected} />}
            <Defense match={match} list={list} coop={coop} />
          </div>
        )}
      </div>
    </section>
  );
}

/** fill 是和本回合最高伤害的比例，画成数据区里的水位。 */
function Operator({ id, unit: u, fill, measured }: { id: string; unit: Unit; fill: number; measured: boolean }) {
  const plan = useEntryPlan();
  const gear = u.gear ?? [];
  return (
    <div class={'op' + (u.elite ? ' is-elite' : '') + (measured && !u.damage ? ' is-idle' : '')} data-k={id}>
      <div class="op-face" title={u.name + (u.elite ? ' · 精锐' : '')}>
        <Icon name={u.name} src={u.av ? avatarUrl(u.av) : undefined} size={0} />
        {u.elite && (
          <span class="op-star" aria-hidden="true">
            ★
          </span>
        )}
      </div>
      <div class="op-gear">
        {Array.from({ length: Math.max(2, gear.length) }, (_, k) => (
          <span class={gear[k] ? (/^精锐/.test(gear[k]) ? 'is-elite' : '') : 'none'}>
            {gear[k] && <Icon name={gear[k].replace(/^精锐(.+)/, '$1 · 精锐')} src={equipUrl(gear[k])} size={0} />}
          </span>
        ))}
      </div>
      <div class="op-data" data-fill={fill.toFixed(4)}>
        <div class="op-name" title={u.name}>
          {u.name}
          {u.combined && <small> ×{u.combined}</small>}
        </div>
        {measured && (
          <>
            <div class="op-dmg" title={u.damage ? Math.round(u.damage).toLocaleString() : undefined}>
              {u.included ? <small>已合计</small> : u.damage ? <Count v={u.damage} pace={() => pace(plan, 'damage', 700)} /> : '—'}
            </div>
            <div class="op-dps">
              DPS <b>{u.dps?.toLocaleString() ?? '—'}</b>
            </div>
          </>
        )}
        <canvas class="water" aria-hidden="true" />
      </div>
    </div>
  );
}
