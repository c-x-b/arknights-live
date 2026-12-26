/**
 * 设置页独立子组件：插件与资源包管理（主题包 / 语音音效包 / 异常隔离 / 目录导入与热重载）。
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { COMPUTE_KINDS, type ComputePluginKind, type PluginRecord, type PluginRuntimeSnapshot } from '../../../src/main/plugins/types';
import { Row, Toggle } from '../career/Companion';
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

export function PluginManagerSection() {
  const api = window.api;
  const [snapshot, setSnapshot] = useState<PluginRuntimeSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [dragVolume, setDragVolume] = useState<number | null>(null);
  const draggingVolumeRef = useRef(false);
  const pendingVolumeRef = useRef<number | null>(null);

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
        void api?.pluginsSetAudio?.({ volume: pending }).then((snap) => {
          if (snap) setSnapshot(snap);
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

  const handleReload = async () => {
    if (!api?.pluginsReload || busy) return;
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
    try {
      const snap = await api.pluginsSetAudio(patch, opts);
      if (!draggingVolumeRef.current) setSnapshot(snap);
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
    if (previewing) {
      stopPluginVoicePreview();
      setPreviewing(false);
      return;
    }
    const active = snapshot?.activeVoice;
    if (!active?.sampleClipUrl) {
      setNotice({ kind: 'warn', text: '当前语音包没有可试听的音频片段。' });
      return;
    }
    setNotice(null);
    setPreviewing(true);
    const ok = previewPluginVoiceClip(active.sampleClipUrl, active.volumeScale, {
      onEnded: () => setPreviewing(false),
      onError: (reason) => {
        setPreviewing(false);
        setNotice({ kind: 'err', text: `试听播放失败：${reason}` });
      },
    });
    if (!ok) {
      setPreviewing(false);
      setNotice({ kind: 'err', text: '试听播放失败，请检查音频文件。' });
    }
  };

  const plugins = snapshot?.plugins ?? [];
  const themePlugins = plugins.filter((p) => p.status === 'ready' && p.manifest?.kind === 'theme');
  const voicePlugins = plugins.filter((p) => p.status === 'ready' && p.manifest?.kind === 'voice');
  const errorPlugins = plugins.filter((p) => p.status === 'error');
  const unsupportedPlugins = plugins.filter((p) => p.status === 'unsupported');
  const activeThemeId = snapshot?.activeThemeId ?? null;
  const activeVoiceId = snapshot?.activeVoiceId ?? null;
  const audio = snapshot?.audio ?? { muted: false, volume: 0.8 };
  const effectiveVolume = dragVolume ?? audio.volume;
  const volumePct = Math.round(Math.max(0, Math.min(1, effectiveVolume)) * 100);

  if (!api?.pluginsState) return null;

  return (
    <section class="card settings-card" data-settings="plugins">
      <div class="settings-card-head">
        <h2>插件与资源包</h2>
        <span class="setting-desc">
          主题 {themePlugins.length} · 语音 {voicePlugins.length}
          {errorPlugins.length > 0 ? ` · 异常 ${errorPlugins.length}` : ''}
        </span>
      </div>

      <Row
        title="插件目录与导入"
        hint="存放在用户数据目录，与软件增量更新完全解耦；支持选文件夹或 .zip 直接导入"
      >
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
          <button type="button" class="btn-ghost" onClick={() => void handleOpenDir()}>
            打开插件目录 ↗
          </button>
        </div>
      </Row>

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

      {/* 主题包区 */}
      <div class="plg-group">
        <div class="plg-group-head">
          <span class="plg-group-title">主题皮肤包（Theme）</span>
          <span class="plg-group-sub">热同步覆盖主面板、悬浮窗与外侧窄栏</span>
        </div>
        <div class="plg-list">
          <div class={`plg-item ${activeThemeId === null ? 'is-active' : ''}`}>
            <div class="plg-item-main">
              <div class="plg-item-title-row">
                <span class="plg-item-name">默认主题（内置）</span>
                {activeThemeId === null && <span class="plg-badge is-active">使用中</span>}
              </div>
              <div class="plg-item-meta">Rhodes Tactical HUD 默认配色与透明层次</div>
            </div>
            <div class="plg-item-controls">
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
              <div key={p.id} class={`plg-item ${active ? 'is-active' : ''}`}>
                <div class="plg-item-main">
                  <div class="plg-item-title-row">
                    <span class="plg-item-name">{p.manifest?.name || p.id}</span>
                    <span class="plg-badge mono">{p.id}</span>
                    {active && <span class="plg-badge is-active">使用中</span>}
                  </div>
                  <div class="plg-item-meta">{summarizeMeta(p)}</div>
                </div>
                <div class="plg-item-controls">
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

          {themePlugins.length === 0 && (
            <div class="plg-empty">尚未安装外部主题包。可点击上方「导入文件夹」或「导入 ZIP」添加，零插件时零额外开销。</div>
          )}
        </div>
      </div>

      {/* 语音/音效包区 */}
      <div class="plg-group">
        <div class="plg-group-head">
          <span class="plg-group-title">语音 / 音效包（Voice）</span>
          <span class="plg-group-sub">实时对局事件播报（单点播放防叠音，含冷却节流）</span>
        </div>

        <Row title="语音播报静音" hint="开启后立即停止并静音所有语音包提示音">
          <Toggle
            label="语音播报静音"
            checked={audio.muted}
            change={(muted) => void handleAudioPatch({ muted })}
          />
        </Row>

        <Row title="播报主音量" hint="与语音包内单事件音量倍率叠乘，默认 80%">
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
        </Row>

        <div class="plg-list">
          <div class={`plg-item ${activeVoiceId === null ? 'is-active' : ''}`}>
            <div class="plg-item-main">
              <div class="plg-item-title-row">
                <span class="plg-item-name">关闭语音播报（默认）</span>
                {activeVoiceId === null && <span class="plg-badge is-active">使用中</span>}
              </div>
              <div class="plg-item-meta">未启用语音包时不监听音频事件，保持零开销</div>
            </div>
            <div class="plg-item-controls">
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
              <div key={p.id} class={`plg-item ${active ? 'is-active' : ''}`}>
                <div class="plg-item-main">
                  <div class="plg-item-title-row">
                    <span class="plg-item-name">{p.manifest?.name || p.id}</span>
                    <span class="plg-badge mono">{p.id}</span>
                    {active && <span class="plg-badge is-active">使用中</span>}
                  </div>
                  <div class="plg-item-meta">{summarizeMeta(p)}</div>
                </div>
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
            );
          })}

          {voicePlugins.length === 0 && (
            <div class="plg-empty">尚未安装语音/音效包。导入后可启用并在实局中响应开局、休整、漏怪预警、盟约升阶与 Boss 来袭事件。</div>
          )}
        </div>
      </div>

      <div class="plg-group">
        <div class="plg-group-head">
          <span class="plg-group-title">推演与阵型插件</span>
          <span class="plg-group-sub">外置插件运行本机代码，请仅授权可信来源</span>
        </div>
        {COMPUTE_KINDS.map(kind => {
          const choices = plugins.filter(p => p.status === 'ready' && p.manifest?.kind === kind);
          const selected = choices.find(p => p.enabled);
          const backend = kind === 'sim-backend';
          const reason = snapshot?.computeNotices?.[kind];
          return (
            <div class="plg-list" key={kind}>
              <div class="plg-item">
                <div class="plg-item-main">
                  <div class="plg-item-name">
                    {backend ? '推演引擎' : '阵型提案'} · {selected?.id || (backend ? '内置 stronghold-js' : '未启用')}
                  </div>
                  {reason && <div role="status" class="plg-item-err">{reason}</div>}
                </div>
              </div>
              {choices.map(p => (
                <div class={`plg-item ${p.enabled ? 'is-active' : ''}`} key={p.id}>
                  <div class="plg-item-main">
                    <div class="plg-item-name">{p.manifest?.name} · {p.id}</div>
                    <div class="plg-item-meta">{summarizeMeta(p)}</div>
                  </div>
                  <button type="button" class="btn-ghost" disabled={busy}
                    onClick={() => void handleCompute(kind, p.enabled ? null : p.id)}>
                    {p.enabled ? '停用' : '检查并启用'}
                  </button>
                </div>
              ))}
            </div>
          );
        })}
      </div>

      {/* 异常隔离与未支持类型 */}
      {(errorPlugins.length > 0 || unsupportedPlugins.length > 0) && (
        <div class="plg-group">
          <div class="plg-group-head">
            <span class="plg-group-title">已隔离 / 暂未支持</span>
            <span class="plg-group-sub">问题插件已自动隔离，不会影响主程序或其他插件</span>
          </div>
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
      )}

      {snapshot?.pluginsDir && (
        <div class="plg-foot mono">
          目录：{snapshot.pluginsDir}
        </div>
      )}
    </section>
  );
}
