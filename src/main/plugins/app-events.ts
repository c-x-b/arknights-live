/**
 * 只读对局状态跃迁事件提取器（AppEventTracker）。
 *
 * 直接消费现有的 ViewState / SimViewState 快照差值，不修改 src/engine/engine.ts 或 src/main/sim-service.ts。
 * - idle 快照保持未初始化态，直到首帧有效对局数据到达才建基线，确保中途切入（round > 1）可靠跳过历史刷屏；
 * - match:start 仅在正式入局（round >= 1）触发，避免赛前选人/取消匹配重复触发；
 * - match:end 按 R14/R15 Boss 胜负口径与常规血量口径一致判定 win；
 * - 盟约升阶按单局最高已达档位（peak tier）记录，避免休整期挪动棋子反复重播；
 * - sim:leak_warning 仅在休整期、自身视角、非未来波次且尚无 actualBattle 时触发。
 */
import type { ViewState } from '../../engine/engine';
import type { SimViewState } from '../sim-service';
import type { AppEvent } from './types';

function computeMatchWin(state: ViewState): boolean {
  const boss = state.boss && state.boss.round === state.round ? state.boss : null;
  if (boss) {
    return Boolean(boss.hidden) || boss.hp === 0;
  }
  return (state.hp ?? 0) > 0;
}

export class AppEventTracker {
  private initialized = false;
  private matchActive = false;
  private matchEnded = false;
  private lastPhase: ViewState['phase'] = 'idle';
  private lastRound = 0;
  private lastPrepRound = 0;
  private lastBattleStartRound = 0;
  private lastBattleEndRound = 0;
  private lastBossRound = 0;
  private lastCountdownKey = '';
  private lastSimLeakRound = 0;
  private lastSimLeakVal = 0;
  private peakBondTiers = new Map<string, number>();

  reset(): void {
    this.initialized = false;
    this.matchActive = false;
    this.matchEnded = false;
    this.lastPhase = 'idle';
    this.lastRound = 0;
    this.lastPrepRound = 0;
    this.lastBattleStartRound = 0;
    this.lastBattleEndRound = 0;
    this.lastBossRound = 0;
    this.lastCountdownKey = '';
    this.lastSimLeakRound = 0;
    this.lastSimLeakVal = 0;
    this.peakBondTiers.clear();
  }

  /** 以当前快照初始化基线（不派发历史事件），适合对局中途刚启用语音包时调用。 */
  prime(state: ViewState | null, sim?: SimViewState | null): void {
    this.reset();
    if (!state) return;
    const inMatch = state.round >= 1;
    if (!inMatch) return;
    this.initialized = true;
    this.lastPhase = state.phase;
    this.lastRound = state.round;
    this.matchActive = state.phase !== 'result';
    this.matchEnded = state.phase === 'result';
    if (state.phase === 'prep') this.lastPrepRound = state.round;
    if (state.phase === 'battle') this.lastBattleStartRound = state.round;
    if (state.battle) this.lastBattleEndRound = state.round;
    if (state.round >= 14) this.lastBossRound = state.round;
    const isSelfView = state.viewingSeat == null || state.mySeat == null || state.viewingSeat === state.mySeat;
    if (isSelfView) {
      for (const cov of state.covenants ?? []) {
        this.peakBondTiers.set(cov.id, cov.tier);
      }
    }
    if (sim && sim.status === 'ready' && sim.isSelf && !sim.isFutureWave && sim.result) {
      this.lastSimLeakRound = sim.result.round;
      this.lastSimLeakVal = Number.isFinite(sim.result.meanLeaks) ? Math.max(0, sim.result.meanLeaks) : 0;
    }
  }

  onViewState(state: ViewState, now = Date.now()): AppEvent[] {
    const events: AppEvent[] = [];

    // 尚未进入正式回合（idle 或赛前选人 prematch / round=0）：重置并保持未初始化，避免中途切入保护失效或选人阶段重复播报
    if (state.phase === 'idle' || state.round < 1) {
      if (this.initialized) this.reset();
      return events;
    }

    // 不经 idle 的连续新一局切换（回合回落，或终局后开启新回合）
    if (
      this.initialized &&
      ((this.lastRound >= 1 && state.round < this.lastRound) || (this.matchEnded && state.phase !== 'result'))
    ) {
      this.reset();
    }

    if (!this.initialized) {
      // 中途加入（round > 1）只建立基线，不触发开局/盟约/Boss 历史事件刷屏
      if (state.round > 1) {
        this.prime(state);
        return events;
      }
      this.initialized = true;
    }

    if (!this.matchActive && state.phase !== 'result') {
      this.matchActive = true;
      this.matchEnded = false;
      events.push({
        type: 'match:start',
        timestamp: now,
        round: state.round,
      });
    }

    if (state.round >= 14 && state.round !== this.lastBossRound && state.phase !== 'result') {
      this.lastBossRound = state.round;
      const bossName =
        state.boss?.name ||
        (state.round >= 15 ? state.plannedBosses?.hidden?.name : state.plannedBosses?.normal?.name) ||
        undefined;
      events.push({
        type: 'boss:incoming',
        timestamp: now,
        round: state.round,
        ...(bossName ? { bossName } : {}),
      });
    }

    if (state.phase === 'prep' && (this.lastPhase !== 'prep' || state.round !== this.lastPrepRound)) {
      this.lastPrepRound = state.round;
      this.lastCountdownKey = '';
      events.push({
        type: 'round:prep_start',
        timestamp: now,
        round: state.round,
      });
    }

    if (state.phase === 'battle' && (this.lastPhase !== 'battle' || state.round !== this.lastBattleStartRound)) {
      this.lastBattleStartRound = state.round;
      events.push({
        type: 'round:battle_start',
        timestamp: now,
        round: state.round,
      });
    }

    if (state.battle && state.round !== this.lastBattleEndRound) {
      this.lastBattleEndRound = state.round;
      events.push({
        type: 'round:battle_end',
        timestamp: now,
        round: state.round,
        leaks: state.battle.leaks,
        win: state.battle.leaks === 0,
      });
    }

    // 仅本机视角检测盟约升阶，并记录单局最高已达档位防止休整挪子重复刷屏
    const isSelfView = state.viewingSeat == null || state.mySeat == null || state.viewingSeat === state.mySeat;
    if (isSelfView && Array.isArray(state.covenants)) {
      for (const cov of state.covenants) {
        const prevPeak = this.peakBondTiers.get(cov.id) ?? 0;
        if (cov.tier > prevPeak && cov.active) {
          this.peakBondTiers.set(cov.id, cov.tier);
          events.push({
            type: 'bond:tier_up',
            timestamp: now,
            round: state.round,
            bondId: cov.id,
            bondName: cov.name,
            tier: cov.tier,
          });
        } else if (cov.tier > prevPeak) {
          this.peakBondTiers.set(cov.id, cov.tier);
        }
      }
    }

    if (state.phase === 'result' && !this.matchEnded) {
      this.matchEnded = true;
      this.matchActive = false;
      events.push({
        type: 'match:end',
        timestamp: now,
        round: state.round,
        win: computeMatchWin(state),
      });
    }

    this.lastPhase = state.phase;
    this.lastRound = state.round;
    return events;
  }

  onSimState(sim: SimViewState | null, now = Date.now()): AppEvent[] {
    if (
      !sim ||
      sim.status !== 'ready' ||
      sim.stale ||
      !sim.isSelf ||
      sim.isFutureWave ||
      !sim.result ||
      sim.result.actualBattle ||
      this.lastPhase !== 'prep'
    ) {
      return [];
    }
    const round = sim.result.round;
    const meanLeaks = sim.result.meanLeaks;
    if (!Number.isFinite(meanLeaks) || meanLeaks <= 0) {
      if (round === this.lastSimLeakRound) {
        this.lastSimLeakVal = 0;
      }
      return [];
    }

    // 同回合内仅在首次预计漏怪或漏怪显著恶化（+0.5 以上）时再提醒，避免调站位重复刷屏
    const worsened = round === this.lastSimLeakRound && (this.lastSimLeakVal === 0 || meanLeaks >= this.lastSimLeakVal + 0.5);
    if (round !== this.lastSimLeakRound || worsened) {
      this.lastSimLeakRound = round;
      this.lastSimLeakVal = meanLeaks;
      return [
        {
          type: 'sim:leak_warning',
          timestamp: now,
          round,
          expectedLeaks: meanLeaks,
        },
      ];
    }
    return [];
  }

  /** 预留休整倒计时提醒事件（当上游提供剩余秒数时按回合+阈值去重触发）。 */
  emitPrepCountdown(round: number, remainingSec: number, now = Date.now()): AppEvent[] {
    if (!Number.isFinite(round) || round <= 0 || !Number.isFinite(remainingSec) || remainingSec < 0) return [];
    const bucket = Math.ceil(remainingSec);
    const key = `${round}:${bucket}`;
    if (key === this.lastCountdownKey) return [];
    this.lastCountdownKey = key;
    return [
      {
        type: 'round:prep_countdown',
        timestamp: now,
        round,
        remainingSec: bucket,
      },
    ];
  }
}
