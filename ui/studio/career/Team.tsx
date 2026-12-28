import type { MatchReview } from '@engine/review';
import { useSectionEntry } from './entry';
import type { Match } from './model';
import { teamOf, type Amount, type Life, type TeamBond } from './review-model';
import { bondUrl, Icon, plainName, Strategy } from './Visuals';

const SHOWN = 4;

/** 队友对比：四个座位逐项对照，只在联机局出现。 */
export function Team({ match, review }: { match: Match; review: MatchReview }) {
  const { bosses, rows } = teamOf(match, review);
  // 大家的盟约来自同一回合时写在表头，不一样的在那一行单独标。
  const at = Math.max(0, ...rows.map((r) => r.bonds?.round ?? 0));
  return (
    <section ref={useSectionEntry('team')} class="team" data-wait>
      <div class="sec-head">
        <h2 data-no="06">队友对比</h2>
      </div>
      <div class="team-scroll">
        <table>
          <thead>
            <tr>
              <th>席位</th>
              <th>策略</th>
              <th>{at ? `R${at} 战前盟约` : '战前盟约'}</th>
              <th class="num">漏怪</th>
              <th class="num">兜怪</th>
              {bosses.map((b) => (
                <th class="num" title={b.name}>
                  R{b.round} 首领伤害
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.seat} class={r.me ? 'is-me' : ''} data-seat={r.seat}>
                <td>
                  P{r.seat}
                  {r.me && <b> 我</b>}
                </td>
                <td>
                  <span class="tm-who" title={r.strategies.map(plainName).join(' → ') || undefined}>
                    {r.strategies.length > 0 && <Strategy name={r.strategies.at(-1)!} size={30} />}
                    <span>{plainName(r.strategies.at(-1) ?? '—')}</span>
                    <LifeTag life={r.life} />
                  </span>
                </td>
                <td>{r.bonds ? <Bonds list={r.bonds.list} round={r.bonds.round} at={at} /> : '—'}</td>
                <Num amount={r.leaks} tone="leak" />
                <Num amount={r.cover} tone="cover" />
                {r.damage.map((d, i) => (
                  <Damage amount={d} team={bosses[i].team} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LifeTag({ life }: { life: Life }) {
  if (life.state === 'out')
    return <small class="is-dead">{life.from === life.to ? `R${life.to} 出局` : `R${life.from}–R${life.to} 出局`}</small>;
  if (life.state === 'absent') return <small title="开局时生命就是 0">未参战</small>;
  if (life.state === 'gone') return <small title="开始记录时生命已经是 0">已离场</small>;
  return null;
}

/** round 是这些盟约所在的回合，和表头的 at 不同时单独标出来。 */
function Bonds({ list, round, at }: { list: TeamBond[]; round: number; at: number }) {
  const all = list
    .map((b) => [b.name, b.stack != null && b.stack + ' 层', b.count + ' 人', !b.active && '未激活'].filter(Boolean).join(' · '))
    .join('\n');
  return (
    <span class="tm-bonds" title={`R${round} 战前记录${all && '\n' + all}`}>
      {round !== at && <small>R{round}</small>}
      {list.slice(0, SHOWN).map((b) => (
        <span class={b.active ? '' : 'is-dark'}>
          <Icon name={b.name} src={bondUrl(b.id)} size={24} />
          {b.stack || b.name}
        </span>
      ))}
      {!list.length && '无'}
    </span>
  );
}

const least = '只统计到这么多，实际不会更少';
function Num({ amount, tone }: { amount: Amount | null; tone: 'leak' | 'cover' }) {
  return (
    <td class={'num' + (amount?.v ? ' is-' + tone : '')} title={amount?.least ? least : undefined}>
      {amount ? (amount.least ? '≥' : '') + Math.round(amount.v).toLocaleString() : '—'}
    </td>
  );
}

/** 首领伤害和它占全队的比例；全队伤害测不到时比例留空。 */
function Damage({ amount, team }: { amount: Amount | null; team: number }) {
  if (!amount) return <td class="num">—</td>;
  const full = Math.round(amount.v).toLocaleString();
  const tip = [amount.least && least, team && '全队 ' + Math.round(team).toLocaleString()].filter(Boolean).join('\n');
  return (
    <td class="num" title={tip || undefined}>
      {(amount.least ? '≥' : '') + full}
      <span class="tm-share">{team ? shareText(Math.min(1, amount.v / team), amount.least) : '—'}</span>
    </td>
  );
}
function shareText(share: number, atLeast: boolean) {
  const pct = share * 100;
  if (!pct) return '0%';
  if (pct < 0.1) return atLeast ? '—' : '<0.1%';
  return atLeast ? '≥' + (Math.floor(pct * 10 + 1e-8) / 10).toFixed(1) + '%' : pct.toFixed(1) + '%';
}
