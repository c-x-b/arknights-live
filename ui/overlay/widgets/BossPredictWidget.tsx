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

type LimitRow = NonNullable<SimViewState['limits']>[number];

// 单击判限以向上取整后的整数为准，避免把 299999 四舍五入显示成 30 万。
function hitDamage(value: number) {
  return Math.ceil(value).toLocaleString('en-US');
}

function attribution(row: LimitRow) {
  if (row.base == null) return '去拐伤害未知';
  const base = hitDamage(row.base);
  const estimate = row.approximate ? '估算 · ' : '';
  if (row.count && Math.ceil(row.base) >= 300_000) return `${estimate}本体已触限 ${base}`;
  const label = row.count && row.sources.length ? '带拐触限' : '去拐';
  return `${estimate}${label} · 本体 ${base}`;
}

// 用布局像素翻页，避免叠加 F9 缩放和显示器 DPI。末页回到第一项。
function nextLimitPage(event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement;
  const body = button.closest('.ov-limit')?.querySelector<HTMLElement>('.ov-limit-body');
  if (!body) return;
  body.scrollTop = body.scrollTop + body.clientHeight >= body.scrollHeight - 1
    ? 0 : body.scrollTop + body.clientHeight;
}

function pendingText(sim: SimViewState | null) {
  if (sim?.status === 'disabled') return '推演已关闭';
  if (sim?.status === 'unavailable') return '推演服务不可用';
  if (sim?.status === 'error') return sim.error || '推演失败';
  if (sim?.status === 'running' && sim.bossProgress) {
    const { seconds, damage: total, remaining } = sim.bossProgress;
    return `已推演 ${seconds} 秒 · 累计 ${damage(total)} · 血池剩余 ${remaining}%`;
  }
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
  const current = matching && (sim.status === 'ready' || sim.status === 'running') ? sim : null;
  const boss = current?.boss;
  const limits = current?.limits ?? boss?.limits ?? [];
  const capped = limits.filter(row => row.count > 0).length;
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
      {limits.length > 0 && (
        <div class={`ov-limit ${capped ? 'is-capped' : ''}`} key={`${state.round}:${target}:${capped > 0}`}>
          <div class="ov-row">
            <strong>30 万限伤 · 触限 {capped} 项 · 逼近 {limits.length - capped} 项</strong>
            <button
              type="button"
              data-direct-click="1"
              class="ov-btn ov-btn-direct ov-boss-rbtn"
              title="翻页看全部干员与来源，末页回到开头。F9 解锁后可滚动"
              onClick={nextLimitPage}
            >
              翻页 ↓
            </button>
          </div>
          <div class="ov-limit-body" ref={body => {
            if (!body) return;
            const button = body.parentElement?.querySelector('button');
            if (button) button.hidden = body.scrollHeight <= body.clientHeight;
          }}>
            {limits.map(row => (
              <div class={`ov-limit-entry ${row.count ? 'is-capped' : ''}`} key={`${row.uid}:${row.skill}:${row.cause}`}>
                <strong>{row.count ? '已触限' : '逼近'} · {row.name} {row.skill} · 峰值 {hitDamage(row.peak)}</strong>
                <div>
                  {attribution(row)}
                  {row.count > 0 && <span> · 累计 {row.count} 次 · 整击损失约 {damage(row.loss)}</span>}
                </div>
                <div>来源 · {row.sources.join(' + ') || (row.base == null || row.approximate ? '待确认' : '未检出外部增益')}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      {boss?.probeUnavailable
        ? <div class="ov-bp-warn">当前引擎不支持限伤检查</div>
        : !!boss?.probeErrors && <div class="ov-bp-warn">限伤归因不完整 · {boss.probeErrors} 次异常</div>}
    </div>
  );
}
