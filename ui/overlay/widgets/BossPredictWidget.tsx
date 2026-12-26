import type { SimViewState, ViewState } from '@shared/types';

interface Props {
  state: ViewState;
  sim: SimViewState | null;
  hasR14Recap?: boolean;
  onOpenR14Recap?: () => void;
}

function damage(value: number) {
  return value >= 10_000 ? `${(value / 10_000).toFixed(1)}万` : String(Math.round(value));
}

function pendingText(sim: SimViewState | null) {
  if (sim?.status === 'disabled') return '推演已关闭';
  if (sim?.status === 'unavailable') return '推演服务不可用';
  if (sim?.status === 'error') return sim.error || '推演失败';
  if (sim?.status === 'running') return '正在推演…';
  return sim?.reason || '等待首领和阵容数据';
}

export function BossPredictWidget({ state, sim, hasR14Recap = false, onOpenR14Recap }: Props) {
  if (state.round !== 14 && state.round !== 15) return null;
  const target = sim?.bossSelectedSeat ?? state.viewingSeat ?? state.mySeat;
  const viewing = target != null && target !== state.mySeat;
  // 帧和推演走不同 IPC，换波、切换观战和重新摆阵期间不能串用旧结果。
  const matching = sim?.round === state.round && !sim.isFutureWave && !sim.stale &&
    (target != null ? sim.seat === target : sim.isSelf);
  const boss = matching && (sim.status === 'ready' || sim.status === 'running') ? sim.boss : null;
  const ranked = boss ? [...boss.units].sort((a, b) => b.damage - a.damage) : [];
  const deaths = ranked.filter(u => u.deaths > 0).sort((a, b) => b.deaths - a.deaths);
  const missing = boss && boss.participants < boss.expected;
  const name = state.boss?.name || 'Boss';
  return (
    <div class="ov-card ov-card-pad ov-boss-predict accent-cyan">
      <div class="ov-row">
        <span class="ov-title ov-bp-clip" title={name}>R{state.round} {viewing ? `队友 ${target}P` : '我的'}伤害预测 · {name}</span>
        {boss && <span class={missing ? 'ov-bp-warn' : 'ov-muted'}>
          {boss.expected === 1 && !state.modeId?.startsWith('mode_multi_') ? '单人' : `${missing ? '快照不全 ' : '参战 '}${boss.participants}/${boss.expected}`}
        </span>}
        {hasR14Recap && onOpenR14Recap && (
          <button
            type="button"
            data-direct-click="1"
            class="ov-btn ov-btn-direct ov-boss-rbtn"
            title="切回查看 R14 Boss 伤害战报（免解锁直点）"
            onClick={onOpenR14Recap}
          >
            R14 战报
          </button>
        )}
      </div>
      {boss ? (
        <>
          <div class="ov-row ov-bp-damage">
            <strong>平均总伤 {damage(boss.meanDamage)}</strong>
            <span class="ov-muted">{damage(boss.minDamage)} – {damage(boss.maxDamage)}</span>
            <span>血池占比 {boss.poolHp > 0 ? `${(100 * boss.meanDamage / boss.poolHp).toFixed(1)}%` : '—'}</span>
          </div>
          <div class="ov-row">
            <span class={boss.kills ? 'ov-muted' : 'ov-bp-warn'}>
              {boss.killSec == null ? '未击杀' : `击杀均时 ${boss.killSec.toFixed(1)} 秒`} · 击杀 {boss.kills}/{boss.seeds} 遍
            </span>
            {boss.errors > 0 && <span class="ov-bp-warn">引擎异常 {boss.errors} 次</span>}
            <span class="ov-muted">{sim?.status === 'running' ? '继续采样…' : `${Math.round(boss.elapsedMs)} ms`}</span>
          </div>
          {ranked.length > 0 && (
            <div class="ov-bp-ranks" title={ranked.map((u, i) => `${i + 1}. ${u.name}  ${Math.round(u.damage)}`).join('\n')}>
              {ranked.slice(0, 6).map((u, i) => (
                <div key={u.uid} class="ov-bp-rank">
                  <span class="ov-muted mono">{i + 1}</span>
                  <span class="ov-bp-clip">{u.name}</span>
                  <span class="ov-bp-meter">
                    <span style={{ width: `${100 * u.damage / Math.max(1, ranked[0].damage)}%` }} />
                  </span>
                  <strong>{damage(u.damage)}</strong>
                </div>
              ))}
            </div>
          )}
          {deaths.length > 0 && (
            <div class="ov-bp-deaths ov-bp-clip" title={deaths.map(u => `${u.name} 累计阵亡 ${u.deaths} 次`).join('\n')}>
              阵亡预警 · 累计 {deaths.slice(0, 3).map(u => `${u.name} ×${u.deaths}`).join('、')}
              {deaths.length > 3 && ` 等 ${deaths.length} 人`}
            </div>
          )}
        </>
      ) : (
        <div class="ov-muted ov-bp-clip">{pendingText(matching || sim?.round == null ? sim : null)}</div>
      )}
    </div>
  );
}
