/**
 * 独立「插件」一级页面：主题皮肤包 / 语音音效包 / 推演与阵型扩展 / 异常隔离与目录导入。
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  COMPUTE_KINDS,
  type ComputePluginKind,
  type PluginRecord,
  type PluginRuntimeSnapshot,
} from '../../../src/main/plugins/types';
import { Toggle } from '../career/Companion';
import { previewPluginVoiceClip, stopPluginVoicePreview } from './useStudioPluginRuntime';
import './PluginManagerSection.css';

interface NoticeState {
  kind: 'ok' | 'warn' | 'err';
  text: string;
}

function summarizeMeta(rec: PluginRecord): string {
  const m = rec.manifest;
  const parts: string[] = [];
  if (m?.version) parts.push(`v${m.version}`);
  if (m?.author) parts.push(m.author);
  if (rec.stats?.tokenCount) parts.push(`${rec.stats.tokenCount} 项 Token`);
  if (rec.stats?.triggerCount) parts.push(`${rec.stats.triggerCount} 条事件 · ${rec.stats.clipCount ?? 0} 段音频`);
  if (m?.description) parts.push(m.description);
  return parts.join(' · ');
}

export function PluginManagerSection({ active = true }: { active?: boolean } = {}) {
  const api = window.api;
  const [snapshot, setSnapshot] = useState<PluginRuntimeSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [dragVolume, setDragVolume] = useState<number | null>(null);
  const draggingVolumeRef = useRef(false);
  const pendingVolumeRef = useRef<number | null>(null);
  const audioSeqRef = useRef(0);
  const previewingRef = useRef(false);
  const previewVoiceIdRef = useRef<string | null>(null);
  previewingRef.current = previewing;

  useEffect(() => {
    if (!api) return;
    let alive = true;
    let gotPush = false;
    const unsub =
      api.onPluginsState?.((snap) => {
        if (!alive) return;
        gotPush = true;
        setSnapshot(snap);
      }) ?? (() => {});

    void api
      .pluginsState?.()
      .then((snap) => {
        if (alive && !gotPush && snap) setSnapshot(snap);
      })
      .catch(() => {});

    return () => {
      alive = false;
      unsub();
      stopPluginVoicePreview();
    };
  }, [api]);

  useEffect(() => {
    const flushDrag = () => {
      if (!draggingVolumeRef.current) return;
      draggingVolumeRef.current = false;
      const pending = pendingVolumeRef.current;
      pendingVolumeRef.current = null;
      setDragVolume(null);
      if (pending !== null) {
        const seq = ++audioSeqRef.current;
        void api?.pluginsSetAudio?.({ volume: pending }).then((snap) => {
          if (seq === audioSeqRef.current && snap) setSnapshot(snap);
        }).catch(() => {});
      }
    };
    window.addEventListener('pointerup', flushDrag);
    window.addEventListener('pointercancel', flushDrag);
    window.addEventListener('mouseup', flushDrag);
    window.addEventListener('blur', flushDrag);
    return () => {
      window.removeEventListener('pointerup', flushDrag);
      window.removeEventListener('pointercancel', flushDrag);
      window.removeEventListener('mouseup', flushDrag);
      window.removeEventListener('blur', flushDrag);
      flushDrag();
    };
  }, [api]);

  const stopPreviewIfActive = () => {
    previewVoiceIdRef.current = null;
    if (previewingRef.current) {
      previewingRef.current = false;
      stopPluginVoicePreview();
      setPreviewing(false);
    }
  };

  useEffect(() => {
    if (!active) stopPreviewIfActive();
  }, [active]);

  useEffect(() => {
    if (!previewingRef.current) return;
    if (
      snapshot?.audio?.muted ||
      !snapshot?.activeVoice?.sampleClipUrl ||
      (previewVoiceIdRef.current !== null && snapshot.activeVoiceId !== previewVoiceIdRef.current)
    ) {
      stopPreviewIfActive();
    }
  }, [snapshot?.activeVoiceId, snapshot?.activeVoice?.sampleClipUrl, snapshot?.audio?.muted]);

  const handleReload = async () => {
    if (!api?.pluginsReload || busy) return;
    stopPreviewIfActive();
    setBusy(true);
    setNotice(null);
    try {
      const snap = await api.pluginsReload();
      setSnapshot(snap);
      const readyCount = snap.plugins.filter((p) => p.status === 'ready').length;
      const errCount = snap.plugins.filter((p) => p.status === 'error').length;
      setNotice({
        kind: errCount > 0 ? 'warn' : 'ok',
        text: `已重载插件目录：可用 ${readyCount} 个${errCount > 0 ? `，异常隔离 ${errCount} 个` : ''}。`,
      });
    } catch (err) {
      setNotice({ kind: 'err', text: `重载失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenDir = async () => {
    if (!api?.pluginsOpenDir) return;
    try {
      await api.pluginsOpenDir();
    } catch (err) {
      setNotice({ kind: 'err', text: `打开插件目录失败：${err instanceof Error ? err.message : String(err)}` });
    }
  };

  const handleImport = async (kind: 'folder' | 'zip') => {
    const fn = kind === 'folder' ? api?.pluginsImportFolder : api?.pluginsImportZip;
    if (!fn || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fn();
      if (res.snapshot) setSnapshot(res.snapshot);
      if (res.canceled) return;
      if (res.ok) {
        setNotice({
          kind: 'ok',
          text: `已导入插件「${res.name || res.pluginId}」，可在下方直接启用。`,
        });
      } else {
        setNotice({ kind: 'err', text: res.error || '导入插件失败' });
      }
    } catch (err) {
      setNotice({ kind: 'err', text: `导入失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleSelectTheme = async (pluginId: string | null) => {
    if (!api?.pluginsSetTheme || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.pluginsSetTheme(pluginId);
      setSnapshot(res.snapshot);
      if (!res.ok) {
        setNotice({ kind: 'err', text: res.error || '切换主题失败，已保持默认主题' });
      } else {
        setNotice({
          kind: 'ok',
          text: pluginId ? `已启用主题「${res.snapshot.activeTheme?.name || pluginId}」，三窗已同步热生效。` : '已恢复默认主题。',
        });
      }
    } catch (err) {
      setNotice({ kind: 'err', text: `切换主题失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleSelectVoice = async (pluginId: string | null) => {
    if (!api?.pluginsSetVoice || busy) return;
    stopPreviewIfActive();
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.pluginsSetVoice(pluginId);
      setSnapshot(res.snapshot);
      if (!res.ok) {
        setNotice({ kind: 'err', text: res.error || '切换语音包失败，已自动停用' });
      } else {
        setNotice({
          kind: 'ok',
          text: pluginId ? `已启用语音包「${res.snapshot.activeVoice?.name || pluginId}」。` : '已停用语音播报。',
        });
      }
    } catch (err) {
      setNotice({ kind: 'err', text: `切换语音包失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleCompute = async (kind: ComputePluginKind, id: string | null) => {
    if (busy || !api?.pluginsSetCompute) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.pluginsSetCompute(kind, id);
      setSnapshot(res.snapshot);
      if (!res.ok) setNotice({ kind: 'warn', text: res.error || '切换计算插件失败' });
    } catch {
      setNotice({ kind: 'err', text: '无法切换计算插件' });
    } finally {
      setBusy(false);
    }
  };

  const handleAudioPatch = async (patch: { muted?: boolean; volume?: number }, opts?: { deferSave?: boolean }) => {
    if (!api?.pluginsSetAudio) return;
    const seq = ++audioSeqRef.current;
    if (patch.muted) stopPreviewIfActive();
    try {
      const snap = await api.pluginsSetAudio(patch, opts);
      if (seq === audioSeqRef.current && !draggingVolumeRef.current) setSnapshot(snap);
    } catch {
      /* ignore */
    }
  };

  const handleVolumeInput = (val: number) => {
    const vol = Math.round(Math.max(0, Math.min(100, val))) / 100;
    draggingVolumeRef.current = true;
    pendingVolumeRef.current = vol;
    setDragVolume(vol);
    void handleAudioPatch({ volume: vol }, { deferSave: true });
  };

  const handleVolumeCommit = (val: number) => {
    const vol = Math.round(Math.max(0, Math.min(100, val))) / 100;
    draggingVolumeRef.current = false;
    pendingVolumeRef.current = null;
    setDragVolume(null);
    void handleAudioPatch({ volume: vol });
  };

  const handlePreviewActiveVoice = () => {
    if (previewingRef.current || previewing) {
      stopPreviewIfActive();
      return;
    }
    const active = snapshot?.activeVoice;
    if (!active?.sampleClipUrl) {
      setNotice({ kind: 'warn', text: '当前语音包没有可试听的音频片段。' });
      return;
    }
    setNotice(null);
    previewVoiceIdRef.current = snapshot?.activeVoiceId ?? null;
    previewingRef.current = true;
    setPreviewing(true);
    const ok = previewPluginVoiceClip(active.sampleClipUrl, active.volumeScale, {
      onEnded: () => {
        previewVoiceIdRef.current = null;
        previewingRef.current = false;
        setPreviewing(false);
      },
      onError: (reason) => {
        previewVoiceIdRef.current = null;
        previewingRef.current = false;
        setPreviewing(false);
        setNotice({ kind: 'err', text: `试听播放失败：${reason}` });
      },
    });
    if (!ok) {
      previewVoiceIdRef.current = null;
      previewingRef.current = false;
      setPreviewing(false);
      setNotice({ kind: 'err', text: '试听播放失败，请检查音频文件。' });
    }
  };

  const plugins = snapshot?.plugins ?? [];
  const themePlugins = plugins.filter((p) => p.status === 'ready' && p.manifest?.kind === 'theme');
  const voicePlugins = plugins.filter((p) => p.status === 'ready' && p.manifest?.kind === 'voice');
  const computePlugins = plugins.filter(
    (p) => p.status === 'ready' && (p.manifest?.kind === 'sim-backend' || p.manifest?.kind === 'formation-proposer'),
  );
  const errorPlugins = plugins.filter((p) => p.status === 'error');
  const unsupportedPlugins = plugins.filter((p) => p.status === 'unsupported');
  const activeThemeId = snapshot?.activeThemeId ?? null;
  const activeVoiceId = snapshot?.activeVoiceId ?? null;
  const audio = snapshot?.audio ?? { muted: false, volume: 0.8 };
  const effectiveVolume = dragVolume ?? audio.volume;
  const volumePct = Math.round(Math.max(0, Math.min(1, effectiveVolume)) * 100);

  if (!api?.pluginsState) {
    return (
      <div class="plg-page" data-page="plugins">
        <div class="empty-state">
          <h2>插件管理暂不可用</h2>
          <p>请在桌面端完整运行环境中打开「插件」页面以管理主题包、语音音效包与扩展引擎。</p>
        </div>
      </div>
    );
  }

  return (
    <div class="plg-page" data-page="plugins" data-settings="plugins">
      <header class="plg-hero">
        <div class="plg-hero-main">
          <div class="plg-hero-title-row">
            <h1>插件</h1>
            <div class="plg-summary-chips">
              <span class="plg-stat-chip">主题 <b>{themePlugins.length}</b></span>
              <span class="plg-stat-chip">语音 <b>{voicePlugins.length}</b></span>
              <span class="plg-stat-chip">扩展 <b>{computePlugins.length}</b></span>
              {errorPlugins.length > 0 && (
                <span class="plg-stat-chip is-err">异常 <b>{errorPlugins.length}</b></span>
              )}
              {unsupportedPlugins.length > 0 && (
                <span class="plg-stat-chip is-muted">暂未开放 <b>{unsupportedPlugins.length}</b></span>
              )}
            </div>
          </div>
          <p class="plg-hero-desc">
            独立存放于用户数据目录，与软件增量更新解耦；支持文件夹或 ZIP 直接导入与热重载。
          </p>
        </div>
        <div class="plg-actions">
          <button type="button" class="btn-ghost" disabled={busy} onClick={() => void handleImport('folder')}>
            导入文件夹
          </button>
          <button type="button" class="btn-ghost" disabled={busy} onClick={() => void handleImport('zip')}>
            导入 ZIP
          </button>
          <button type="button" class="btn-ghost" disabled={busy} onClick={() => void handleReload()}>
            {busy ? '处理中…' : '重载刷新'}
          </button>
          <button type="button" class="btn-accent" onClick={() => void handleOpenDir()}>
            打开插件目录 ↗
          </button>
        </div>
      </header>

      {snapshot?.fallbackNotice && (
        <div role="status" class="plg-banner is-warn">
          {snapshot.fallbackNotice}
        </div>
      )}

      {notice && (
        <div role="status" class={`plg-banner is-${notice.kind}`}>
          {notice.text}
        </div>
      )}

      <div class="plg-grid">
        {/* 主题皮肤包区 */}
        <section class="card plg-card" data-plugin-section="theme">
          <div class="settings-card-head plg-card-head">
            <div class="plg-head-title-group">
              <h2>主题皮肤包</h2>
              <span class="plg-kind-chip">THEME</span>
            </div>
            <span class="plg-group-sub">热同步主面板、悬浮窗与外侧窄栏</span>
          </div>

          <div class="plg-card-body">
            <div class="plg-card-grid">
              <div class={`plg-tile ${activeThemeId === null ? 'is-active' : ''}`}>
                <div class="plg-tile-top">
                  <div class="plg-item-main">
                    <div class="plg-item-title-row">
                      <span class="plg-item-name">默认主题（内置）</span>
                      {activeThemeId === null && <span class="plg-badge is-active">使用中</span>}
                    </div>
                    <div class="plg-item-meta">Rhodes Tactical HUD 默认配色与透明层次</div>
                  </div>
                  <div class="plg-swatches" aria-hidden="true">
                    <i class="plg-swatch is-bg" />
                    <i class="plg-swatch is-surface" />
                    <i class="plg-swatch is-accent" />
                    <i class="plg-swatch is-rhodes" />
                  </div>
                </div>
                <div class="plg-tile-foot">
                  <span class="plg-tile-hint">三窗实时生效</span>
                  <button
                    type="button"
                    class={activeThemeId === null ? 'btn-ghost' : 'btn-accent'}
                    disabled={busy || activeThemeId === null}
                    onClick={() => void handleSelectTheme(null)}
                  >
                    {activeThemeId === null ? '已生效' : '恢复默认'}
                  </button>
                </div>
              </div>

              {themePlugins.map((p) => {
                const active = activeThemeId === p.id;
                return (
                  <div key={p.id} class={`plg-tile ${active ? 'is-active' : ''}`}>
                    <div class="plg-tile-top">
                      <div class="plg-item-main">
                        <div class="plg-item-title-row">
                          <span class="plg-item-name">{p.manifest?.name || p.id}</span>
                          <span class="plg-badge mono">{p.id}</span>
                          {active && <span class="plg-badge is-active">使用中</span>}
                        </div>
                        <div class="plg-item-meta">{summarizeMeta(p) || '外部主题包'}</div>
                      </div>
                    </div>
                    <div class="plg-tile-foot">
                      <span class="plg-tile-hint">
                        {p.stats?.tokenCount ? `${p.stats.tokenCount} 项 Token 覆写` : 'CSS Token 主题'}
                      </span>
                      <button
                        type="button"
                        class={active ? 'btn-ghost' : 'btn-accent'}
                        disabled={busy}
                        onClick={() => void handleSelectTheme(active ? null : p.id)}
                      >
                        {active ? '停用' : '启用'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {themePlugins.length === 0 && (
              <div class="plg-empty">
                尚未安装外部主题包。点击右上角「导入文件夹」或「导入 ZIP」添加，零插件时零额外开销。
              </div>
            )}
          </div>
        </section>

        {/* 语音 / 音效包区 */}
        <section class="card plg-card" data-plugin-section="voice">
          <div class="settings-card-head plg-card-head">
            <div class="plg-head-title-group">
              <h2>语音 / 音效包</h2>
              <span class="plg-kind-chip">VOICE</span>
            </div>
            <span class="plg-group-sub">单点播报防叠音，含冷却节流</span>
          </div>

          <div class="plg-audio-bar">
            <div class="plg-audio-item">
              <div class="plg-audio-label">
                <span class="setting-title">播报静音</span>
                <span class="plg-group-sub">立即停止提示音</span>
              </div>
              <Toggle
                label="语音播报静音"
                checked={audio.muted}
                change={(muted) => void handleAudioPatch({ muted })}
              />
            </div>
            <div class="plg-audio-divider" aria-hidden="true" />
            <div class="plg-audio-item is-volume">
              <span class="setting-title">主音量</span>
              <div class="plg-volume-row">
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={volumePct}
                  aria-label="语音播报主音量"
                  onPointerDown={() => {
                    draggingVolumeRef.current = true;
                  }}
                  onInput={(e) => {
                    const v = Number((e.currentTarget as HTMLInputElement).value);
                    if (Number.isFinite(v)) handleVolumeInput(v);
                  }}
                  onChange={(e) => {
                    const v = Number((e.currentTarget as HTMLInputElement).value);
                    if (Number.isFinite(v)) handleVolumeCommit(v);
                  }}
                />
                <span class="mono plg-volume-val">{volumePct}%</span>
              </div>
            </div>
          </div>

          <div class="plg-card-body">
            <div class="plg-card-grid">
              <div class={`plg-tile ${activeVoiceId === null ? 'is-active' : ''}`}>
                <div class="plg-tile-top">
                  <div class="plg-item-main">
                    <div class="plg-item-title-row">
                      <span class="plg-item-name">关闭语音播报（默认）</span>
                      {activeVoiceId === null && <span class="plg-badge is-active">使用中</span>}
                    </div>
                    <div class="plg-item-meta">未启用语音包时不监听音频事件，保持零开销</div>
                  </div>
                </div>
                <div class="plg-tile-foot">
                  <span class="plg-tile-hint">零后台音频占用</span>
                  <button
                    type="button"
                    class={activeVoiceId === null ? 'btn-ghost' : 'btn-accent'}
                    disabled={busy || activeVoiceId === null}
                    onClick={() => void handleSelectVoice(null)}
                  >
                    {activeVoiceId === null ? '已关闭' : '关闭'}
                  </button>
                </div>
              </div>

              {voicePlugins.map((p) => {
                const active = activeVoiceId === p.id;
                return (
                  <div key={p.id} class={`plg-tile ${active ? 'is-active' : ''}`}>
                    <div class="plg-tile-top">
                      <div class="plg-item-main">
                        <div class="plg-item-title-row">
                          <span class="plg-item-name">{p.manifest?.name || p.id}</span>
                          <span class="plg-badge mono">{p.id}</span>
                          {active && <span class="plg-badge is-active">使用中</span>}
                        </div>
                        <div class="plg-item-meta">{summarizeMeta(p) || '外部语音/音效包'}</div>
                      </div>
                    </div>
                    <div class="plg-tile-foot">
                      <span class="plg-tile-hint">
                        {p.stats?.clipCount ? `${p.stats.clipCount} 段音频` : '事件音效包'}
                      </span>
                      <div class="plg-item-controls">
                        {active && snapshot?.activeVoice?.sampleClipUrl && (
                          <button type="button" class="btn-ghost" onClick={handlePreviewActiveVoice}>
                            {previewing ? '停止' : '试听'}
                          </button>
                        )}
                        <button
                          type="button"
                          class={active ? 'btn-ghost' : 'btn-accent'}
                          disabled={busy}
                          onClick={() => void handleSelectVoice(active ? null : p.id)}
                        >
                          {active ? '停用' : '启用'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {voicePlugins.length === 0 && (
              <div class="plg-empty">
                尚未安装语音/音效包。导入后可启用并响应开局、休整、漏怪预警、盟约升阶与 Boss 来袭事件。
              </div>
            )}
          </div>
        </section>

        {/* 扩展引擎区 */}
        <section class="card plg-card plg-span-full" data-plugin-section="compute">
          <div class="settings-card-head plg-card-head">
            <div class="plg-head-title-group">
              <h2>推演与阵型扩展</h2>
              <span class="plg-kind-chip">COMPUTE</span>
            </div>
            <span class="plg-group-sub is-warn-note">外置插件运行本机代码，请仅授权可信来源</span>
          </div>

          <div class="plg-card-body">
            <div class="plg-compute-grid">
              {COMPUTE_KINDS.map((kind) => {
                const choices = plugins.filter((p) => p.status === 'ready' && p.manifest?.kind === kind);
                const selected = choices.find((p) => p.enabled);
                const backend = kind === 'sim-backend';
                const reason = snapshot?.computeNotices?.[kind];
                return (
                  <div class="plg-compute-col" key={kind}>
                    <div class="plg-compute-head">
                      <span class="plg-group-title">{backend ? '推演引擎' : '阵型提案'}</span>
                      <span class={`plg-badge mono ${selected ? 'is-active' : ''}`}>
                        {selected?.id || (backend ? '内置 stronghold-js' : '未启用')}
                      </span>
                    </div>
                    {reason && <div role="status" class="plg-item-err">{reason}</div>}
                    {choices.length > 0 ? (
                      <div class="plg-list">
                        {choices.map((p) => (
                          <div class={`plg-item ${p.enabled ? 'is-active' : ''}`} key={p.id}>
                            <div class="plg-item-main">
                              <div class="plg-item-title-row">
                                <span class="plg-item-name">{p.manifest?.name || p.id}</span>
                                <span class="plg-badge mono">{p.id}</span>
                                {p.enabled && <span class="plg-badge is-active">已启用</span>}
                              </div>
                              <div class="plg-item-meta">{summarizeMeta(p)}</div>
                            </div>
                            <div class="plg-item-controls">
                              <button
                                type="button"
                                class={p.enabled ? 'btn-ghost' : 'btn-accent'}
                                disabled={busy}
                                onClick={() => void handleCompute(kind, p.enabled ? null : p.id)}
                              >
                                {p.enabled ? '停用' : '检查并启用'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div class="plg-empty">
                        {backend
                          ? '当前使用内置 stronghold-js 推演核心；未安装外置推演引擎插件。'
                          : '未安装阵型提案插件。启用后需经内置模拟器实测门禁才会生效。'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* 异常隔离与未支持类型 */}
        {(errorPlugins.length > 0 || unsupportedPlugins.length > 0) && (
          <section class="card plg-card plg-span-full" data-plugin-section="isolated">
            <div class="settings-card-head plg-card-head">
              <div class="plg-head-title-group">
                <h2>已隔离 / 暂未支持</h2>
                <span class="plg-kind-chip is-err">ISOLATED</span>
              </div>
              <span class="plg-group-sub">问题插件已自动隔离，不会影响主程序或其他插件</span>
            </div>
            <div class="plg-card-body">
              <div class="plg-list">
                {errorPlugins.map((p) => (
                  <div key={`err-${p.dirName}`} class="plg-item is-error">
                    <div class="plg-item-main">
                      <div class="plg-item-title-row">
                        <span class="plg-item-name">{p.manifest?.name || p.dirName}</span>
                        <span class="plg-badge mono">{p.dirName}</span>
                        <span class="plg-badge is-err">校验失败</span>
                      </div>
                      <div class="plg-item-err">{p.errors.join('；')}</div>
                    </div>
                  </div>
                ))}
                {unsupportedPlugins.map((p) => (
                  <div key={`unsup-${p.dirName}`} class="plg-item is-unsupported">
                    <div class="plg-item-main">
                      <div class="plg-item-title-row">
                        <span class="plg-item-name">{p.manifest?.name || p.dirName}</span>
                        <span class="plg-badge mono">{p.id}</span>
                        <span class="plg-badge is-muted">暂未开放</span>
                      </div>
                      <div class="plg-item-meta">{p.warnings.join('；')}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </div>

      {snapshot?.pluginsDir && (
        <footer class="plg-foot">
          <span class="mono">插件目录：{snapshot.pluginsDir}</span>
          <button type="button" class="btn-ghost" onClick={() => void handleOpenDir()}>
            打开目录 ↗
          </button>
        </footer>
      )}
    </div>
  );
}
