/**
 * 声明式语音/音效包轻量事件音频总线（由 Studio 主窗口单点托管，防三窗叠音）。
 *
 * 特性：
 * - 未启用语音包或静音时直接短路返回，零 Audio 对象开销；
 * - 支持随机（防连续重复）/ 顺序轮播、条件过滤（when）、单规则冷却节流（cooldownMs）；
 * - 串行队列防叠音（上限 3 条防积压），高优先级事件（如 Boss / 漏怪预警）可抢占低优先级播报；
 * - 实时调节主音量时完整保留各规则自身 ruleVolume 与队列中待播片段的实时倍率；
 * - 支持设置页一键试听与停止（带异步播放失败回调）。
 */
import type {
  ActiveVoicePayload,
  AppEvent,
  PluginAudioSettings,
  VoiceTriggerRule,
} from '../../src/main/plugins/types';

export interface AudioPlayerLike {
  volume: number;
  play(): Promise<void> | void;
  pause(): void;
  onended: ((...args: unknown[]) => unknown) | null;
  onerror: ((...args: unknown[]) => unknown) | null;
}

export type AudioPlayerFactory = (url: string) => AudioPlayerLike;

export interface AudioBusOptions {
  createPlayer?: AudioPlayerFactory;
  now?: () => number;
  random?: () => number;
  maxQueueSize?: number;
  preemptPriorityGap?: number;
}

export interface AudioDispatchResult {
  queued: boolean;
  reason?: 'no-voice-pack' | 'muted' | 'no-match' | 'cooldown' | 'dropped-low-priority';
  clipUrl?: string;
  ruleIndex?: number;
}

export interface PreviewClipCallbacks {
  onEnded?: () => void;
  onError?: (reason: string) => void;
}

interface QueuedClip {
  url: string;
  ruleVolume: number;
  priority: number;
  isPreview?: boolean;
  previewScale?: number;
  callbacks?: PreviewClipCallbacks;
}

function defaultCreatePlayer(url: string): AudioPlayerLike {
  const audio = new Audio(url);
  audio.preload = 'auto';
  return audio as unknown as AudioPlayerLike;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function matchesVoiceRule(rule: VoiceTriggerRule, event: AppEvent): boolean {
  if (rule.event !== event.type) return false;
  const w = rule.when;
  if (!w) return true;
  if (w.win !== undefined && event.win !== w.win) return false;
  if (w.minLeaks !== undefined) {
    const leaksVal = event.type === 'sim:leak_warning' ? event.expectedLeaks : event.leaks;
    if (typeof leaksVal !== 'number' || leaksVal < w.minLeaks) return false;
  }
  if (w.minRound !== undefined && (typeof event.round !== 'number' || event.round < w.minRound)) return false;
  if (w.bondId !== undefined && event.bondId !== w.bondId) return false;
  if (w.minTier !== undefined && (typeof event.tier !== 'number' || event.tier < w.minTier)) return false;
  return true;
}

export class PluginAudioBus {
  private voicePack: ActiveVoicePayload | null = null;
  private settings: PluginAudioSettings = { muted: false, volume: 0.8 };
  private readonly createPlayer: AudioPlayerFactory;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly maxQueueSize: number;
  private readonly preemptPriorityGap: number;

  private lastPlayedAt = new Map<number, number>();
  private seqCursor = new Map<number, number>();
  private lastRandomClip = new Map<number, number>();

  private queue: QueuedClip[] = [];
  private activePlayer: AudioPlayerLike | null = null;
  private activeClip: QueuedClip | null = null;

  constructor(opts: AudioBusOptions = {}) {
    this.createPlayer = opts.createPlayer ?? defaultCreatePlayer;
    this.now = opts.now ?? (() => Date.now());
    this.random = opts.random ?? (() => Math.random());
    this.maxQueueSize = opts.maxQueueSize ?? 3;
    this.preemptPriorityGap = opts.preemptPriorityGap ?? 20;
  }

  private computeVolumeForClip(clip: QueuedClip): number {
    if (clip.isPreview) {
      return clamp01(Math.max(0.15, this.settings.volume) * (clip.previewScale ?? 1));
    }
    const packScale = this.voicePack?.volumeScale ?? 1;
    return clamp01(this.settings.volume * packScale * clip.ruleVolume);
  }

  configure(voicePack: ActiveVoicePayload | null, settings: PluginAudioSettings): void {
    const prevKey = this.voicePack ? `${this.voicePack.pluginId}@${this.voicePack.revision}` : '';
    const nextKey = voicePack ? `${voicePack.pluginId}@${voicePack.revision}` : '';

    this.voicePack = voicePack;
    this.settings = {
      muted: Boolean(settings.muted),
      volume: clamp01(settings.volume),
    };

    if (prevKey !== nextKey) {
      this.lastPlayedAt.clear();
      this.seqCursor.clear();
      this.lastRandomClip.clear();
      this.stopAll();
      return;
    }

    if (!this.voicePack || this.settings.muted || this.settings.volume <= 0) {
      if (!this.activeClip?.isPreview) {
        this.stopAll();
      }
    } else if (this.activePlayer && this.activeClip) {
      this.activePlayer.volume = this.computeVolumeForClip(this.activeClip);
    }
  }

  isActive(): boolean {
    return Boolean(this.voicePack && !this.settings.muted && this.settings.volume > 0);
  }

  getQueueLength(): number {
    return this.queue.length;
  }

  dispatch(event: AppEvent): AudioDispatchResult {
    if (!this.voicePack) return { queued: false, reason: 'no-voice-pack' };
    if (this.settings.muted || this.settings.volume <= 0) return { queued: false, reason: 'muted' };

    const candidates: Array<{ rule: VoiceTriggerRule; index: number }> = [];
    for (let i = 0; i < this.voicePack.triggers.length; i++) {
      const rule = this.voicePack.triggers[i];
      if (matchesVoiceRule(rule, event)) {
        candidates.push({ rule, index: i });
      }
    }
    if (candidates.length === 0) return { queued: false, reason: 'no-match' };

    candidates.sort((a, b) => b.rule.priority - a.rule.priority || a.index - b.index);

    const ts = this.now();
    let chosen: { rule: VoiceTriggerRule; index: number } | null = null;
    for (const cand of candidates) {
      const last = this.lastPlayedAt.get(cand.index);
      if (last !== undefined && ts - last < cand.rule.cooldownMs) {
        continue;
      }
      chosen = cand;
      break;
    }

    if (!chosen) return { queued: false, reason: 'cooldown' };

    const clipUrl = this.pickClip(chosen.index, chosen.rule);
    if (!clipUrl) return { queued: false, reason: 'no-match' };

    const item: QueuedClip = {
      url: clipUrl,
      ruleVolume: clamp01(chosen.rule.volume),
      priority: chosen.rule.priority,
    };

    if (this.computeVolumeForClip(item) <= 0) return { queued: false, reason: 'muted' };

    const enqueued = this.enqueue(item);
    if (!enqueued) {
      return { queued: false, reason: 'dropped-low-priority' };
    }

    this.lastPlayedAt.set(chosen.index, ts);
    return { queued: true, clipUrl, ruleIndex: chosen.index };
  }

  /** 设置页试听：不受冷却限制，立刻打断当前播放并播放指定片段。 */
  previewClip(clipUrl: string, volumeScale = 1, callbacks?: PreviewClipCallbacks): boolean {
    if (!clipUrl || typeof clipUrl !== 'string') return false;
    this.stopAll();
    this.startPlayback({
      url: clipUrl,
      ruleVolume: 1,
      priority: 100,
      isPreview: true,
      previewScale: volumeScale,
      callbacks,
    });
    return true;
  }

  stopAll(): void {
    this.queue = [];
    if (this.activePlayer) {
      const player = this.activePlayer;
      const clip = this.activeClip;
      this.activePlayer = null;
      this.activeClip = null;
      player.onended = null;
      player.onerror = null;
      try {
        player.pause();
      } catch {
        /* ignore */
      }
      clip?.callbacks?.onEnded?.();
    }
  }

  dispose(): void {
    this.stopAll();
    this.lastPlayedAt.clear();
    this.seqCursor.clear();
    this.lastRandomClip.clear();
  }

  private pickClip(ruleIndex: number, rule: VoiceTriggerRule): string | null {
    const clips = rule.clips;
    if (!clips || clips.length === 0) return null;
    if (clips.length === 1) return clips[0];

    if (rule.mode === 'sequential') {
      const cur = this.seqCursor.get(ruleIndex) ?? 0;
      const idx = cur % clips.length;
      this.seqCursor.set(ruleIndex, (idx + 1) % clips.length);
      return clips[idx];
    }

    const prevIdx = this.lastRandomClip.get(ruleIndex);
    let idx = Math.floor(clamp01(this.random()) * clips.length);
    if (idx >= clips.length) idx = clips.length - 1;
    if (prevIdx !== undefined && idx === prevIdx) {
      idx = (idx + 1) % clips.length;
    }
    this.lastRandomClip.set(ruleIndex, idx);
    return clips[idx];
  }

  private enqueue(item: QueuedClip): boolean {
    if (!this.activePlayer) {
      this.startPlayback(item);
      return true;
    }

    const activePriority = this.activeClip?.priority ?? -1;
    if (item.priority >= activePriority + this.preemptPriorityGap) {
      const prev = this.activePlayer;
      const prevClip = this.activeClip;
      this.activePlayer = null;
      this.activeClip = null;
      prev.onended = null;
      prev.onerror = null;
      try {
        prev.pause();
      } catch {
        /* ignore */
      }
      prevClip?.callbacks?.onEnded?.();
      this.startPlayback(item);
      return true;
    }

    if (this.queue.length >= this.maxQueueSize) {
      let minIdx = -1;
      let minPri = item.priority;
      for (let i = 0; i < this.queue.length; i++) {
        if (this.queue[i].priority < minPri) {
          minPri = this.queue[i].priority;
          minIdx = i;
        }
      }
      if (minIdx < 0) return false;
      this.queue.splice(minIdx, 1);
    }

    this.queue.push(item);
    this.queue.sort((a, b) => b.priority - a.priority);
    return true;
  }

  private startPlayback(item: QueuedClip): void {
    const vol = this.computeVolumeForClip(item);
    if (!item.isPreview && (this.settings.muted || vol <= 0)) {
      this.playNext();
      return;
    }

    let player: AudioPlayerLike;
    try {
      player = this.createPlayer(item.url);
    } catch (err) {
      item.callbacks?.onError?.(err instanceof Error ? err.message : String(err));
      this.playNext();
      return;
    }

    this.activePlayer = player;
    this.activeClip = item;
    player.volume = vol;

    const finish = (errMsg?: string) => {
      if (this.activePlayer !== player) return;
      this.activePlayer = null;
      this.activeClip = null;
      player.onended = null;
      player.onerror = null;
      if (errMsg) item.callbacks?.onError?.(errMsg);
      else item.callbacks?.onEnded?.();
      this.playNext();
    };

    player.onended = () => finish();
    player.onerror = () => finish('音频文件解码或读取失败');

    try {
      const p = player.play();
      if (p && typeof (p as Promise<void>).catch === 'function') {
        void (p as Promise<void>).catch((err) => {
          finish(err instanceof Error ? err.message : '音频播放被系统拒绝或文件损坏');
        });
      }
    } catch (err) {
      finish(err instanceof Error ? err.message : '音频播放失败');
    }
  }

  private playNext(): void {
    if (this.activePlayer) return;
    const next = this.queue.shift();
    if (!next) return;
    this.startPlayback(next);
  }
}
